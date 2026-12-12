export default function createPeerController(peerStore) {
  return {
    async list(_req, res) {
      try {
        const peers = (await peerStore.listAll()).map(({ pin, ...peer }) => peer);
        return res.json({ peers });
      } catch (err) {
        return res.status(500).json({ error: err.message || 'Failed to load Agents' });
      }
    },

    async add(req, res) {
      try {
        const { address, name, pin } = req.body || {};
        if (!address) {
          return res.status(400).json({ error: 'address is required' });
        }
        const peer = await peerStore.add({ address, name, pin });
        return res.json({ success: true, peer });
      } catch (err) {
        if (err.code === 'DUPLICATE') {
          return res.status(409).json({ error: err.message });
        }
        const status = err.status || (err.code ? 500 : 400);
        return res.status(status).json({ error: err.message || 'Failed to add peer' });
      }
    },

    async remove(req, res) {
      try {
        const id = String(req.query.id || '').trim();
        if (!id) {
          return res.status(400).json({ error: 'id query parameter is required' });
        }
        const ok = await peerStore.remove(id);
        if (!ok) {
          return res.status(404).json({ error: 'Peer not found' });
        }
        return res.json({ success: true });
      } catch (err) {
        return res.status(500).json({ error: err.message || 'Failed to remove peer' });
      }
    },

    async update(req, res) {
      try {
        const id = String(req.body?.id || '').trim();
        if (!id) return res.status(400).json({ error: 'id is required' });
        if (typeof req.body?.enabled !== 'boolean') {
          return res.status(400).json({ error: 'enabled must be a boolean' });
        }
        const peer = await peerStore.updatePeer(id, { enabled: req.body.enabled });
        if (!peer) return res.status(404).json({ error: 'Peer not found' });
        return res.json({ success: true, peer });
      } catch (err) {
        return res.status(500).json({ error: err.message || 'Failed to update peer' });
      }
    },

    async listSharedPrinterHosts(_req, res) {
      try {
        return res.json({ sharedPrinterHosts: await peerStore.listSharedPrinterHosts() });
      } catch (err) {
        return res.status(500).json({ error: err.message || 'Failed to load shared printer PCs' });
      }
    },

    async addSharedPrinterHost(req, res) {
      try {
        const host = await peerStore.addSharedPrinterHost(req.body || {});
        return res.json({ success: true, host });
      } catch (err) {
        const status = err.code === 'DUPLICATE' ? 409 : err.status || (err.code ? 500 : 400);
        return res.status(status).json({ error: err.message || 'Failed to add shared printer host' });
      }
    },

    async updateSharedPrinterHost(req, res) {
      try {
        const id = String(req.body?.id || '').trim();
        if (!id) return res.status(400).json({ error: 'id is required' });
        const host = await peerStore.updateSharedPrinterHost(id, { enabled: req.body?.enabled });
        if (!host) return res.status(404).json({ error: 'Shared printer host not found' });
        return res.json({ success: true, host });
      } catch (err) {
        const status = err.code ? 500 : 400;
        return res.status(status).json({ error: err.message || 'Failed to update shared printer host' });
      }
    },

    async removeSharedPrinterHost(req, res) {
      try {
        const id = String(req.query.id || '').trim();
        if (!id) return res.status(400).json({ error: 'id query parameter is required' });
        const ok = await peerStore.removeSharedPrinterHost(id);
        if (!ok) return res.status(404).json({ error: 'Shared printer host not found' });
        return res.json({ success: true });
      } catch (err) {
        return res.status(500).json({ error: err.message || 'Failed to remove shared printer host' });
      }
    },
  };
}
