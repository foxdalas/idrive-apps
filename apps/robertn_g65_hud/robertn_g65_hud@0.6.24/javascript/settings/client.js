// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// A connection to mgu-render in its own dialect, mgu-render/1
// (protocol.js). It only frames and parses; page.js decides what to send.
const net = require('net');
const EventEmitter = require('events');
const P = require('./protocol');

const SOCKET = '/run/mgu-render/render.sock';

class RenderConnection extends EventEmitter {
    constructor(opts) {
        super();
        this.path = opts.path || SOCKET;
        this.appId = opts.appId;
        this.clock = opts.clock || Date.now;
        this.socket = null;
        this.info = null;          // X_READY
        this.screen = null;        // READY
        this.lastSent = 0;
        this.congested = false;
        this.closed = false;
    }
    connect() {
        const s = this.socket = net.createConnection(this.path);
        const reader = new P.Reader();
        s.on('connect', () => this.send(P.encode.hello(this.appId)));
        s.on('data', (chunk) => {
            try { reader.push(chunk, (type, payload) => this._message(type, payload)); } catch (e) { this._fail(e); }
        });
        s.on('drain', () => { this.congested = false; this.emit('drain'); });
        s.on('error', (e) => this._fail(e));
        s.on('close', () => this._fail(new Error('closed')));
        return this;
    }
    _message(type, p) {
        switch (type) {
            case P.E.X_READY: this.info = P.readyInfo(p); break;
            case P.E.READY:
                this.screen = { version: p.length >= 4 ? p.readUInt32LE(0) : 0, w: p.length >= 8 ? p.readUInt32LE(4) : 0,
                    h: p.length >= 12 ? p.readUInt32LE(8) : 0 };
                this.emit('ready', this.info, this.screen);
                break;
            case P.E.X_STATE: this.emit('state', P.stateInfo(p)); break;
            case P.E.TICK: this.emit('tick'); break;
            case P.E.ERROR: this.emit('refusal', p.toString('utf8').replace(/\0+$/, '')); break;
            case P.E.TOUCH:
                if (p.length >= 12) this.emit('touch', p.readUInt32LE(0), p.readFloatLE(4), p.readFloatLE(8));
                break;
            case P.E.X_CCU: this.emit('ccu', p); break;
            default: break;     // STATS and anything newer
        }
    }
    _fail(e) {
        if (this.closed) return;
        this.closed = true;
        if (this.socket) this.socket.destroy();
        this.emit('close', e);
    }
    send(buf) {
        if (this.closed || !this.socket) return false;
        this.lastSent = this.clock();
        if (!this.socket.write(buf)) this.congested = true;
        return true;
    }
    close() {
        if (this.closed) return;
        this.closed = true;
        if (this.socket) this.socket.destroy();
    }
}

module.exports = { RenderConnection, SOCKET };
