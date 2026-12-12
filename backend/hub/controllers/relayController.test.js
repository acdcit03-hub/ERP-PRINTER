import assert from 'node:assert/strict';
import test from 'node:test';
import createRelayController from './relayController.js';

function response() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

test('Agent config includes only enabled shared printer PCs', async () => {
  const peer = {
    id: 'office-pc',
    name: 'Office PC',
    address: '192.168.29.177:4001',
    enabled: true,
  };
  let sharedPrinterHosts = [
    { host: '192.168.29.123', enabled: true },
    { host: '192.168.29.124', enabled: false },
    { host: '192.168.29.125', enabled: true },
  ];
  const peerStore = {
    findById: async () => peer,
    list: async () => [peer],
    listSharedPrinterHosts: async (enabledOnly) =>
      enabledOnly
        ? sharedPrinterHosts.filter((entry) => entry.enabled)
        : sharedPrinterHosts,
  };

  const controller = createRelayController({
    peerStore,
    relay: {},
    jobQueue: {},
  });
  const res = response();
  await controller.config({ query: { peerId: peer.id } }, res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.sharedPrinterHosts, ['192.168.29.123', '192.168.29.125']);

  peer.enabled = false;
  const disabledAgentResponse = response();
  await controller.config({ query: { peerId: peer.id } }, disabledAgentResponse);
  assert.equal(disabledAgentResponse.statusCode, 404);
});
