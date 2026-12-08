import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { normalizeAgentAddress } from '../../shared/utils/network.js';

/**
 * Peer store persisted to peers.json
 * Default peer is synced from .env (PRINT_AGENT_HOST, PRINT_PEER_ID, …).
 */
export default class PeerStore {
  constructor(filePath, defaults = {}) {
    this.filePath = filePath;
    this.defaultAgentPort = Number(defaults.agentPort || 8001);
    this.defaultAgentHost = String(defaults.agentHost || '').trim();
    this.defaultPeerId = String(defaults.peerId || 'office-pc').trim();
    this.defaultPeerName = String(defaults.peerName || 'Office PC').trim();
    this.defaultPeerPin = String(defaults.peerPin || '');
    this.defaultPeerMode = String(defaults.peerMode || 'relay').trim() || 'relay';
    this.peers = [];
    this.load();
    this.syncDefaultFromEnv();
  }

  load() {
    try {
      if (!fs.existsSync(this.filePath)) {
        this.peers = [];
        return;
      }
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const data = JSON.parse(raw);
      if (Array.isArray(data)) {
        this.peers = data;
        return;
      }
      this.peers = Array.isArray(data?.peers) ? data.peers : [];
    } catch {
      this.peers = [];
    }
  }

  save() {
    const dir = path.dirname(this.filePath);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(this.filePath, JSON.stringify(this.peers, null, 2), 'utf8');
  }

  /** Build / refresh the configured office peer from env-backed defaults */
  syncDefaultFromEnv() {
    const host = this.defaultAgentHost;
    if (!host) {
      if (this.peers.length === 0) {
        this.peers = [this._localFallback()];
        this.save();
      }
      return;
    }

    const port = this.defaultAgentPort;
    const id = this.defaultPeerId || 'office-pc';
    const address = `${host}:${port}`;
    const peer = {
      id,
      name: this.defaultPeerName || 'Office PC',
      address,
      url: `http://${host}:${port}`,
      pin: this.defaultPeerPin || '',
      mode: this.defaultPeerMode || 'relay',
    };

    const idx = this.peers.findIndex((p) => p.id === id);
    if (idx >= 0) {
      this.peers[idx] = { ...this.peers[idx], ...peer };
    } else {
      this.peers.unshift(peer);
    }
    this.save();
  }

  _localFallback() {
    const host = this.defaultAgentHost || '127.0.0.1';
    const port = this.defaultAgentPort;
    return {
      id: this.defaultPeerId || 'office-pc',
      name: this.defaultPeerName || 'Office PC',
      address: `${host}:${port}`,
      url: `http://${host}:${port}`,
      pin: this.defaultPeerPin || '',
      mode: this.defaultPeerMode || 'relay',
    };
  }

  list() {
    return this.peers.slice();
  }

  findById(id) {
    return this.peers.find((p) => p.id === id) || null;
  }

  findByUrl(url) {
    const target = String(url || '').replace(/\/$/, '').toLowerCase();
    return this.peers.find((p) => String(p.url || '').replace(/\/$/, '').toLowerCase() === target) || null;
  }

  add({ address, name, pin = '' }) {
    const normalized = normalizeAgentAddress(address, this.defaultAgentPort);
    if (this.findByUrl(normalized.baseUrl)) {
      const err = new Error('Agent URL already registered');
      err.code = 'DUPLICATE';
      throw err;
    }

    const peer = {
      id: crypto.randomBytes(8).toString('hex'),
      name: String(name || normalized.host).trim() || normalized.host,
      address: `${normalized.host}:${normalized.port}`,
      url: normalized.baseUrl,
      pin: String(pin || ''),
    };

    this.peers.push(peer);
    this.save();
    return peer;
  }

  remove(id) {
    const peer = this.findById(id);
    if (!peer) {
      return false;
    }
    this.peers = this.peers.filter((p) => p.id !== id);
    this.save();
    return true;
  }
}
