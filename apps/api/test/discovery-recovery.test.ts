import {expect,it,vi} from 'vitest';
import {create,execute,reserve} from '../src/discovery/session.js';
import {config} from '../src/discovery/space.js';
import {discoveryRoutes} from '../src/discovery/routes.js';
import {validatorCompiler} from 'fastify-type-provider-zod';
import Fastify from 'fastify';

const mock=vi.hoisted(()=>({saved:'',calls:0}));
vi.mock('node:sqlite',()=>({
  DatabaseSync:class {
    exec(){}
    prepare(){return {
      all:()=>[{body:mock.saved}],
      run:(body:string)=>{mock.saved=body}
    }}
    close(){}
  }
}));
vi.mock('../src/services/checkout/network.js',()=>({
  topology:async()=>({healthy:false,connections:[]})
}));
vi.mock('../src/services/checkout/runner.js',()=>({
  run:async()=>{mock.calls++},
  load:(key:string)=>key==='journal'?null:{status:'failed',trials:[]}
}));
it('preserves an interrupted checkpoint without automatically injecting',async()=>{
  const s=create(config.parse({seed:3}));
  s.state='running';
  reserve(s,s.queue[0]!);
  mock.saved=JSON.stringify(s);
  const app=Fastify();
  app.setValidatorCompiler(validatorCompiler);
  await app.register(discoveryRoutes);
  await app.ready();
  const restored=JSON.parse(mock.saved);
  expect(restored.state).toBe('interrupted');
  expect(restored.rows[0].id).toBe(s.current!.id);
  expect(restored.reserved).toBe(1);
  expect(mock.calls).toBe(0);
  await app.close();
});
it('halts without recording an application failure when cleanup cannot be verified',async()=>{
  const s=create(config.parse({seed:3}));
  s.state='running';
  await execute(s,()=>{});
  expect(s.state).toBe('failed');
  expect(s.rows.map(r=>r.outcome)).toEqual(['infrastructure']);
  expect(s.corpus).toEqual({});
  expect(s.cleanup).toBe(false);
});
