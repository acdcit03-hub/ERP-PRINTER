import assert from 'node:assert/strict';
import test from 'node:test';
import { isMissingAgentConfigRoute } from './hubClient.js';

test('treats an older Hub HTML 404 as a missing config route', () => {
  assert.equal(
    isMissingAgentConfigRoute({
      status: 404,
      data: { raw: '<pre>Cannot GET /api/agent/config</pre>' },
    }),
    true
  );
});

test('keeps a registered-agent JSON 404 as a real config failure', () => {
  assert.equal(
    isMissingAgentConfigRoute({
      status: 404,
      data: { error: 'Unknown or disabled Agent' },
    }),
    false
  );
});

test('does not treat a successful config response as a missing route', () => {
  assert.equal(
    isMissingAgentConfigRoute({
      status: 200,
      data: { sharedPrinterHosts: [] },
    }),
    false
  );
});
