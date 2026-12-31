const servers = ['Mu-Baidu-zy', 'Mole-Tailscale', 'FINS-4090', 'Offline-only'].map((host, i) => ({
  host,
  online: i < 2,
  connecting: false,
  configured: true,
}))
const tunnels = [
  ['Jupyter', 0, 8888, 8888, 'Running'],
  ['TensorBoard', 0, 6006, 6006, 'Running'],
  ['Jupyter', 1, 8888, 8889, 'Running'],
  ['WebUI', 1, 7860, 7860, 'Failed'],
  ['Docs', 2, 8080, 9000, 'Stopped'],
].map(([name, s, remote, local, phase], i) => ({
  id: String(i),
  host: servers[s].host,
  name,
  remote,
  local,
  phase,
  port: phase === 'Running' ? local : undefined,
  target: '127.0.0.1',
  error: phase === 'Failed' ? 'Address already in use' : undefined,
}))
export { servers, tunnels }
