
export const GLOBAL_STORAGE_LIMIT_BYTES = 8_000_000_000;

export const STORAGE_ALERT_THRESHOLDS = {
  NORMAL: 0,
  WARN_70: 0.70,
  WARN_85: 0.85,
  WARN_95: 0.95,
  FULL_100: 1.00
};

class StorageQuotaManager {
  constructor(limit = GLOBAL_STORAGE_LIMIT_BYTES) {
    this.limit = limit;
    this.usedBytes = 0;
    this.reservedBytes = 0;
    this.initialized = false;
  }

  setUsedBytes(bytes) {
    this.usedBytes = Math.max(0, Number(bytes) || 0);
    this.initialized = true;
  }

  // One-time startup hydration from the DB. Later calls are ignored so a
  // stale SUM cannot overwrite bytes committed/reclaimed since startup.
  // Explicit reconciliation still uses setUsedBytes.
  hydrateUsedBytes(bytes) {
    if (this.initialized) return false;
    this.setUsedBytes(bytes);
    return true;
  }

  // Test/maintenance helper: forget hydration state.
  reset() {
    this.usedBytes = 0;
    this.reservedBytes = 0;
    this.initialized = false;
  }

  getQuotaStatus() {
    const totalCommitted = this.usedBytes;
    const effectiveUsed = totalCommitted + this.reservedBytes;
    const availableBytes = Math.max(0, this.limit - effectiveUsed);
    const usagePercent = Math.min(100, Math.round((effectiveUsed / this.limit) * 10000) / 100);

    let alertLevel = 'normal';
    const ratio = effectiveUsed / this.limit;
    if (ratio >= STORAGE_ALERT_THRESHOLDS.FULL_100) {
      alertLevel = 'full_100';
    } else if (ratio >= STORAGE_ALERT_THRESHOLDS.WARN_95) {
      alertLevel = 'warning_95';
    } else if (ratio >= STORAGE_ALERT_THRESHOLDS.WARN_85) {
      alertLevel = 'warning_85';
    } else if (ratio >= STORAGE_ALERT_THRESHOLDS.WARN_70) {
      alertLevel = 'warning_70';
    }

    return {
      limitBytes: this.limit,
      usedBytes: totalCommitted,
      reservedBytes: this.reservedBytes,
      effectiveUsedBytes: effectiveUsed,
      availableBytes,
      usagePercent,
      alertLevel,
      isFull: effectiveUsed >= this.limit
    };
  }

  reserve(bytes) {
    const requested = Math.max(0, Number(bytes) || 0);
    const effectiveUsed = this.usedBytes + this.reservedBytes;
    if (effectiveUsed + requested > this.limit) {
      const remaining = Math.max(0, this.limit - effectiveUsed);
      const err = new Error(`Storage quota exceeded. Required: ${requested} bytes, Available: ${remaining} bytes (Limit: 8 GB).`);
      err.code = 'STORAGE_QUOTA_EXCEEDED';
      err.status = 413;
      err.availableBytes = remaining;
      throw err;
    }
    this.reservedBytes += requested;
    return true;
  }




  release(bytes) {
    const requested = Math.max(0, Number(bytes) || 0);
    this.reservedBytes = Math.max(0, this.reservedBytes - requested);
  }




  commit(reservedBytes, actualBytes) {
    const res = Math.max(0, Number(reservedBytes) || 0);
    const act = Math.max(0, Number(actualBytes) || 0);
    this.reservedBytes = Math.max(0, this.reservedBytes - res);
    this.usedBytes += act;
  }




  reclaim(bytes) {
    const reclaimed = Math.max(0, Number(bytes) || 0);
    this.usedBytes = Math.max(0, this.usedBytes - reclaimed);
  }
}

export const storageQuota = new StorageQuotaManager();
