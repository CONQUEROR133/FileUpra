import { build } from 'vite'

await build({
  configFile: false,
  ssr: { noExternal: true },
  build: {
    ssr: 'server/webauthn.mjs',
    target: 'node24',
    outDir: 'dist-server',
    rolldownOptions: { output: { entryFileNames: 'webauthn.mjs', codeSplitting: false } },
  },
})
