var blockSchemas = {};

export function registerBlockSchema(type, schema) {
  blockSchemas[type] = schema;
}

export function getBlockSchema(type) {
  return blockSchemas[type] || null;
}

export function getAllBlockSchemas() {
  return Object.assign({}, blockSchemas);
}





export function validateBlock(block) {
  if (!block || typeof block !== 'object') {
    return { valid: false, errors: ['Block is not an object'] };
  }
  if (!block.type || typeof block.type !== 'string') {
    return { valid: false, errors: ['Block missing required "type" field'] };
  }
  if (!block.data || typeof block.data !== 'object') {
    return { valid: false, errors: ['Block missing required "data" field'] };
  }

  var schema = blockSchemas[block.type];
  if (!schema) {
    return { valid: false, errors: ['Unknown block type: ' + block.type] };
  }

  var errors = [];
  var data = block.data;


  if (schema.required) {
    schema.required.forEach(function(field) {
      if (data[field] === undefined || data[field] === null) {
        errors.push('Missing required field: ' + field);
      }
    });
  }


  if (schema.fields) {
    Object.keys(schema.fields).forEach(function(field) {
      var fieldSchema = schema.fields[field];
      var value = data[field];
      if (value === undefined || value === null) return;

      if (fieldSchema.type === 'string' && typeof value !== 'string') {
        errors.push('Field "' + field + '" should be a string, got ' + typeof value);
      } else if (fieldSchema.type === 'number' && typeof value !== 'number') {
        errors.push('Field "' + field + '" should be a number, got ' + typeof value);
      } else if (fieldSchema.type === 'boolean' && typeof value !== 'boolean') {
        errors.push('Field "' + field + '" should be a boolean, got ' + typeof value);
      } else if (fieldSchema.type === 'array' && !Array.isArray(value)) {
        errors.push('Field "' + field + '" should be an array, got ' + typeof value);
      } else if (fieldSchema.type === 'object' && (typeof value !== 'object' || Array.isArray(value))) {
        errors.push('Field "' + field + '" should be an object, got ' + typeof value);
      } else if (fieldSchema.enum && fieldSchema.enum.indexOf(value) === -1) {
        errors.push('Field "' + field + '" value "' + value + '" not in allowed values: ' + fieldSchema.enum.join(', '));
      }
    });
  }

  return { valid: errors.length === 0, errors: errors };
}





export function migrateBlock(block) {
  if (!block || !block.type) return block;

  var schema = blockSchemas[block.type];
  if (!schema) return block;

  var data = block.data || {};


  if (schema.fields) {
    Object.keys(schema.fields).forEach(function(field) {
      if (data[field] === undefined && schema.fields[field].default !== undefined) {
        data[field] = schema.fields[field].default;
      }
    });
  }


  if (schema.fields) {
    Object.keys(schema.fields).forEach(function(field) {
      var fieldSchema = schema.fields[field];
      var value = data[field];
      if (value === undefined || value === null) return;

      if (fieldSchema.type === 'number' && typeof value === 'string') {
        var num = parseInt(value);
        if (!isNaN(num)) data[field] = num;
      } else if (fieldSchema.type === 'string' && typeof value === 'number') {
        data[field] = String(value);
      }
    });
  }


  if (schema.migrate) {
    data = schema.migrate(data);
  }

  block.data = data;
  return block;
}




export function migrateBlocks(blocks) {
  if (!Array.isArray(blocks)) return [];

  return blocks.map(function(block) {

    if (!block.id) {
      block.id = generateBlockId();
    }


    block = migrateBlock(block);


    if (block.data) {
      if (Array.isArray(block.data.blocks)) {
        block.data.blocks = migrateBlocks(block.data.blocks);
      }
      if (Array.isArray(block.data.columns)) {
        block.data.columns.forEach(function(col) {
          if (Array.isArray(col.blocks)) {
            col.blocks = migrateBlocks(col.blocks);
          }
        });
      }
      if (Array.isArray(block.data.tabs)) {
        block.data.tabs.forEach(function(tab) {
          if (Array.isArray(tab.blocks)) {
            tab.blocks = migrateBlocks(tab.blocks);
          }
        });
      }
      if (Array.isArray(block.data.sections)) {
        block.data.sections.forEach(function(section) {
          if (Array.isArray(section.blocks)) {
            section.blocks = migrateBlocks(section.blocks);
          }
        });
      }
    }

    return block;
  });
}




export function generateBlockId() {
  return 'blk_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 8);
}




export function findBlockById(blocks, id) {
  if (!Array.isArray(blocks)) return null;
  for (var i = 0; i < blocks.length; i++) {
    var block = blocks[i];
    if (block.id === id) return block;
    if (block.data) {
      if (Array.isArray(block.data.blocks)) {
        var found = findBlockById(block.data.blocks, id);
        if (found) return found;
      }
      if (Array.isArray(block.data.columns)) {
        for (let j = 0; j < block.data.columns.length; j++) {
          if (Array.isArray(block.data.columns[j].blocks)) {
            const found = findBlockById(block.data.columns[j].blocks, id);
            if (found) return found;
          }
        }
      }
      if (Array.isArray(block.data.tabs)) {
        for (let j = 0; j < block.data.tabs.length; j++) {
          if (Array.isArray(block.data.tabs[j].blocks)) {
            const found = findBlockById(block.data.tabs[j].blocks, id);
            if (found) return found;
          }
        }
      }
      if (Array.isArray(block.data.sections)) {
        for (let j = 0; j < block.data.sections.length; j++) {
          if (Array.isArray(block.data.sections[j].blocks)) {
            const found = findBlockById(block.data.sections[j].blocks, id);
            if (found) return found;
          }
        }
      }
    }
  }
  return null;
}
