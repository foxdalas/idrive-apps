// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
const assert = require('assert');
const fs = require('fs');
const net = require('net');
const { Archives } = require('../package/javascript/hud_log');
const { until } = require('./fixture');

async function run() {
    const dir = fs.mkdtempSync('/tmp/hud-archive-');
    const socket = dir+'/logs.sock';
    const url = 'http://192.168.1.1:8475/'+'1'.repeat(32)+'/';
    const msg = (saving,link,archives) => JSON.stringify({ev:'state',saving,url:link,archives})+'\n';
    let peer, saves = 0, updates = 0;
    const client = new Archives(() => updates++, socket);
    const server = net.createServer(s => {
        peer = s;
        const first = msg(false,null,[]);
        s.write(first.slice(0,7));
        setImmediate(() => s.write(first.slice(7)));
        s.on('data',data => {
            assert.strictEqual(String(data),'{"cmd":"save"}\n');
            saves++;
            s.write(msg(true,url,[])+msg(false,url,[{name:'example'}]));
        });
    });
    try {
        await new Promise(resolve => server.listen(socket,resolve));
        client.open(false);
        await until(() => client.state, 'archive state');
        assert.strictEqual(saves,0);
        assert.strictEqual(client.state.url,null);
        client.open(true);
        client.open(true);
        await until(() => client.state && client.state.count === 1,'saved logs');
        assert.strictEqual(saves,1);
        assert.strictEqual(client.state.url,url);
        peer.write(msg(false,'https://example.com/',[]));
        await until(() => !client.state.url,'reject unrelated links');
        peer.destroy();
        await until(() => !client.state,'forget download link');
        client.open(true);
        await until(() => saves === 2 && client.state.count === 1,'retry on tap');
        client.close();
        assert(!client.state && updates > 2);
    } finally {
        client.close();
        if (peer) peer.destroy();
        server.close();
        fs.rmdirSync(dir);
    }
}
run().catch(e => { console.error(e); process.exitCode = 1; });
