import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SnapshotClock, RecoveryTimers } from './state.mjs';
import { CliBridge } from './rpc.mjs';

test('snapshot cannot commit after a newer run or CLI replacement', () => {
 const clock=new SnapshotClock();
 const beforeRun=clock.capture();clock.advance();assert.equal(clock.accept(beforeRun),false);
 const beforeRestart=clock.capture();clock.replace();assert.equal(clock.accept(beforeRestart),false);
 const first=clock.capture(),second=clock.capture();assert.equal(clock.accept(second),true);assert.equal(clock.accept(first),false);
});

test('CLI exit replaces a pending network task retry with its own 60 second restart', () => {
 let now=0,next=0;const tasks=new Map();
 const timers=new RecoveryTimers({now:()=>now,set:(fn,delay)=>{const id=++next;tasks.set(id,{fn,at:now+delay});return id;},clear:id=>tasks.delete(id)});
 let taskCalls=0,restarts=0;
 assert.equal(timers.scheduleTask(()=>taskCalls++),60000);
 now=30000;assert.equal(timers.scheduleRestart(()=>restarts++),90000);
 assert.equal(tasks.size,1);assert.equal([...tasks.values()][0].at,90000);
 [...tasks.values()][0].fn();assert.equal(restarts,1);assert.equal(taskCalls,0);
 timers.cancelAll();
});

test('stopping cancels all automatic recovery', () => {
 const cancelled=[];const timers=new RecoveryTimers({set:()=>17,clear:id=>cancelled.push(id)});
 timers.scheduleTask(()=>assert.fail());timers.cancelAll();assert.deepEqual(cancelled,[17]);assert.equal(timers.task,null);
});

test('RPC correlates out of order responses and preserves Unicode separators',async()=>{
 const bridge=new CliBridge({});const sent=[];bridge.write=async record=>sent.push(record);
 const first=bridge.request('get_state'),second=bridge.request('get_messages');
 bridge.receive({type:'response',id:sent[1].id,success:true,data:{text:'a\u2028b\u2029c'}});
 bridge.receive({type:'response',id:sent[0].id,success:true,data:{ok:true}});
 assert.deepEqual(await first,{ok:true});assert.equal((await second).text,'a\u2028b\u2029c');
});
