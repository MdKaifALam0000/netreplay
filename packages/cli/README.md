# NetReplay CLI

Use Node.js 20 or later. The command talks to an existing NetReplay API.
Install the local archive from the repository root with
`npm install --global ./release/netreplay-1.0.0-cli.tgz`.

```sh
netreplay --version
netreplay --help
netreplay doctor
netreplay engines list
netreplay scenarios list
netreplay scenarios run added_latency
```

Use `NETREPLAY_API_URL` to override the default API at http://127.0.0.1:3100.
Use a trusted local API and a dedicated test target. The CLI does not install Docker or start services.
See the [project](https://github.com/MdKaifALam0000/netreplay) for installation and recovery instructions.
