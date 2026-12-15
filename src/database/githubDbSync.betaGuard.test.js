import { describe, it, expect, beforeEach } from 'vitest';
import { evaluateBetaExportGuard, markTablesRestoreFailed, resetExportGuardState } from './githubDbSync.js';
import { BETA_TABLE } from './betaChatDb.js';

describe('evaluateBetaExportGuard', () => {
  beforeEach(() => resetExportGuardState());

  it('blocks an empty beta mirror from replacing a remote copy with rows in full exports', () => {
    expect(evaluateBetaExportGuard(0, 5000)).toMatchObject({ code: 'emptied' });
  });

  it('allows an empty upload from a dirty-table flush (retention pruning, PRJ-46)', () => {
    expect(evaluateBetaExportGuard(0, 5000, { allowEmpty: true })).toBeNull();
  });

  it('allows uploads with rows and empty-over-empty', () => {
    expect(evaluateBetaExportGuard(3, 5000)).toBeNull();
    expect(evaluateBetaExportGuard(0, 2)).toBeNull();
  });

  it('blocks any beta upload after its restore failed', () => {
    markTablesRestoreFailed([BETA_TABLE]);
    expect(evaluateBetaExportGuard(10, 5000, { allowEmpty: true })).toMatchObject({ code: 'partial_restore' });
  });
});
