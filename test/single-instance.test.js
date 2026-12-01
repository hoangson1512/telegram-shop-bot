// Chỉ một bản bot chạy trên máy: bản thứ hai không lấy được khóa
const test = require('node:test');
const assert = require('node:assert');
const { acquire } = require('../src/singleInstance');

test('khóa một bản: lần hai không lấy được, trả khóa rồi lấy lại được', async () => {
  const port = 41000 + Math.floor(Math.random() * 1000);
  const first = await acquire(port);
  assert.ok(first, 'bản đầu lấy được khóa');
  assert.strictEqual(await acquire(port), null, 'bản thứ hai bị từ chối');
  await new Promise((r) => first.close(r));
  const again = await acquire(port);
  assert.ok(again, 'bot tắt rồi thì chạy lại được');
  again.close();
});


test('lỗi mở cổng khóa không được báo thành công', async (t) => {
  const { EventEmitter } = require('node:events');
  t.mock.method(require('node:net'),'createServer',()=>{
    const server=new EventEmitter();
    server.listen=()=>{process.nextTick(()=>server.emit('error',Object.assign(new Error('permission'),{code:'EACCES'})));};
    return server;
  });
  await assert.rejects(acquire(3199),{code:'EACCES'});
});
