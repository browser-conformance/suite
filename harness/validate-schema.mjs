#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WORKSPACE_ROOT } from '../adapters/shared/config.mjs';

function resolveRef(rootSchema, ref) {
  if (!ref.startsWith('#/')) throw new Error(`Unsupported $ref: ${ref}`);
  const parts = ref.slice(2).split('/');
  let cur = rootSchema;
  for (const part of parts) {
    if (cur == null || typeof cur !== 'object' || !(part in cur)) {
      throw new Error(`Unresolvable $ref: ${ref}`);
    }
    cur = cur[part];
  }
  return cur;
}

function matchesType(value, type) {
  if (type === 'null') return value === null;
  if (type === 'array') return Array.isArray(value);
  if (type === 'object') return value !== null && typeof value === 'object' && !Array.isArray(value);
  if (type === 'integer') return typeof value === 'number' && Number.isInteger(value);
  if (type === 'number') return typeof value === 'number' && Number.isFinite(value);
  if (type === 'string') return typeof value === 'string';
  if (type === 'boolean') return typeof value === 'boolean';
  return false;
}

function validateNode(rootSchema, schema, value, path, errors) {
  if (schema.$ref) {
    return validateNode(rootSchema, resolveRef(rootSchema, schema.$ref), value, path, errors);
  }

  if (schema.type !== undefined) {
    const allowed = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!allowed.some((t) => matchesType(value, t))) {
      errors.push(`${path}: expected type ${allowed.join('|')}, got ${value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value}`);
      return;
    }
  }

  if (schema.const !== undefined && value !== schema.const) {
    errors.push(`${path}: expected const ${JSON.stringify(schema.const)}, got ${JSON.stringify(value)}`);
  }

  if (schema.enum !== undefined && !schema.enum.includes(value)) {
    errors.push(`${path}: value ${JSON.stringify(value)} not in enum [${schema.enum.join(', ')}]`);
  }

  if (typeof value === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) {
      errors.push(`${path}: length ${value.length} < minLength ${schema.minLength}`);
    }
    if (schema.maxLength !== undefined && value.length > schema.maxLength) {
      errors.push(`${path}: length ${value.length} > maxLength ${schema.maxLength}`);
    }
    if (schema.format === 'date-time' && Number.isNaN(Date.parse(value))) {
      errors.push(`${path}: invalid date-time "${value}"`);
    }
  }

  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) {
      errors.push(`${path}: value ${value} < minimum ${schema.minimum}`);
    }
  }

  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) {
      errors.push(`${path}: array length ${value.length} < minItems ${schema.minItems}`);
    }
    if (schema.items) {
      value.forEach((item, idx) => validateNode(rootSchema, schema.items, item, `${path}[${idx}]`, errors));
    }
  }

  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    const keys = Object.keys(value);
    if (schema.minProperties !== undefined && keys.length < schema.minProperties) {
      errors.push(`${path}: object has ${keys.length} properties < minProperties ${schema.minProperties}`);
    }
    for (const reqKey of schema.required || []) {
      if (!(reqKey in value)) {
        errors.push(`${path}: missing required property "${reqKey}"`);
      }
    }
    const props = schema.properties || {};
    for (const key of keys) {
      if (key in props) {
        validateNode(rootSchema, props[key], value[key], `${path}.${key}`, errors);
      } else if (schema.additionalProperties === false) {
        errors.push(`${path}: unexpected additional property "${key}"`);
      } else if (schema.additionalProperties && typeof schema.additionalProperties === 'object') {
        validateNode(rootSchema, schema.additionalProperties, value[key], `${path}.${key}`, errors);
      }
    }
  }
}

export async function validateResultsObject(data) {
  const schemaPath = resolve(WORKSPACE_ROOT, 'schema/results.schema.json');
  const schema = JSON.parse(await readFile(schemaPath, 'utf8'));
  const errors = [];
  validateNode(schema, schema, data, '$', errors);
  return { ok: errors.length === 0, errors };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const target = process.argv[2] || 'results/latest/summary.json';
  const absTarget = resolve(WORKSPACE_ROOT, target);
  const data = JSON.parse(await readFile(absTarget, 'utf8'));
  const result = await validateResultsObject(data);
  if (!result.ok) {
    console.error(`Schema validation FAILED for ${target}:`);
    for (const err of result.errors) console.error(' - ' + err);
    process.exit(1);
  }
  console.log(`Schema validation OK: ${target} conforms to schema/results.schema.json`);
}
