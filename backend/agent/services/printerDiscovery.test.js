import assert from 'node:assert/strict';
import test from 'node:test';
import { parseSharedPrinterHosts } from './printerDiscovery.js';

test('parses and de-duplicates shared printer hosts', () => {
  assert.deepEqual(
    parseSharedPrinterHosts(' 192.168.29.123, OFFICE-PC,office-pc ,,'),
    ['192.168.29.123', 'OFFICE-PC']
  );
});

test('accepts an empty shared printer host list', () => {
  assert.deepEqual(parseSharedPrinterHosts(' , '), []);
});

test('rejects paths and command-like input as shared printer hosts', () => {
  assert.throws(
    () => parseSharedPrinterHosts('\\\\OFFICE-PC\\Printer'),
    /Invalid shared printer host/
  );
  assert.throws(
    () => parseSharedPrinterHosts('192.168.29.123; Get-Process'),
    /Invalid shared printer host/
  );
});
