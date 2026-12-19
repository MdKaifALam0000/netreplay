import { it, expect, vi, afterEach } from 'vitest';
import { runCli } from '../src/index.js';
import { CliApiClient } from '../src/client.js';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it('submits discovery configuration and uses the session owner for management', async () => {
  const id = '11111111-1111-4111-8111-111111111111';
  const token = '22222222-2222-4222-8222-222222222222';
  vi.stubEnv('NETREPLAY_DISCOVERY_TOKEN', token);
  const send = vi.spyOn(CliApiClient.prototype, 'discovery').mockResolvedValue({id});
  expect(await runCli(['discovery','create','examples/discovery.json'])).toBe(0);
  expect(send).toHaveBeenCalledWith('', {token, config:expect.objectContaining({seed:19})});
  for(const command of ['start','pause','resume','cancel']){
    expect(await runCli(['discovery',command,id])).toBe(0);
    expect(send).toHaveBeenLastCalledWith('/'+id+'/'+command, expect.objectContaining({token}));
  }
});
it('rejects invalid IDs before contacting the lab',async()=>{
  const send=vi.spyOn(CliApiClient.prototype,'discovery');
  expect(await runCli(['discovery','show','invalid'])).toBe(2);
  expect(send).not.toHaveBeenCalled();
});
