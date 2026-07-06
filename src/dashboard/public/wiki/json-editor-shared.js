// Field name mapping for media block types
export const MEDIA_FIELDS = {
  image: 'src',
  video: 'url',
  hero: 'background',
  gallery: 'src'
};

export function getMediaField(type) {
  return MEDIA_FIELDS[type] || 'url';
}

export function esc(s) {
  if (!s) return '';
  return s.toString().replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
}

export function validateJsonContent(data, callbacks) {
  if (!data) {
    if (callbacks.onError) callbacks.onError('Invalid JSON syntax');
    return { valid: false, mediaMissing: [] };
  }
  if (!Array.isArray(data)) {
    if (callbacks.onError) callbacks.onError('JSON must be an array of blocks');
    return { valid: false, mediaMissing: [] };
  }

  var mediaMissing = [];

  for (var i = 0; i < data.length; i++) {
    var blk = data[i];
    if (!blk.id) {
      if (callbacks.onError) callbacks.onError('Block at index ' + i + ' is missing "id"');
      return { valid: false, mediaMissing: [] };
    }
    if (!blk.type) {
      if (callbacks.onError) callbacks.onError('Block ' + blk.id + ' is missing "type"');
      return { valid: false, mediaMissing: [] };
    }

    var mediaField = getMediaField(blk.type);
    if (blk.type === 'image' || blk.type === 'video') {
      if (!blk.data || !blk.data[mediaField]) {
        mediaMissing.push(blk);
      }
    }
    if (blk.type === 'gallery' && blk.data && Array.isArray(blk.data.images)) {
      blk.data.images.forEach(function(img, idx) {
        var gf = getMediaField('gallery');
        if (!img[gf]) {
          mediaMissing.push({ id: blk.id + '-img-' + idx, parentId: blk.id, type: 'gallery-image', index: idx });
        }
      });
    }
  }

  return { valid: mediaMissing.length === 0, mediaMissing: mediaMissing };
}

export function generateDiff(oldBlocks, newBlocks) {
  var add = 0, mod = 0, del = 0;
  var items = [];

  var oldMap = {};
  oldBlocks.forEach(function(b) { oldMap[b.id] = b; });
  var newMap = {};
  newBlocks.forEach(function(b) { newMap[b.id] = b; });

  newBlocks.forEach(function(nb) {
    var ob = oldMap[nb.id];
    if (!ob) {
      add++;
      items.push({ type: 'add', blockType: nb.type, label: 'New block added' });
    } else if (JSON.stringify(ob) !== JSON.stringify(nb)) {
      mod++;
      items.push({ type: 'mod', blockType: nb.type, label: 'Block modified' });
    }
  });

  oldBlocks.forEach(function(ob) {
    if (!newMap[ob.id]) {
      del++;
      items.push({ type: 'del', blockType: ob.type, label: 'Block deleted' });
    }
  });

  var unchanged = (add === 0 && mod === 0 && del === 0 && oldBlocks.length === newBlocks.length);

  return { add: add, mod: mod, del: del, items: items, unchanged: unchanged };
}
