import { build } from 'vite'

// Each standalone module replaces its source at the same path on Termux.
for (const [source, file] of [
  ['server/webauthn.mjs', 'webauthn.mjs'],
  ['src/payroll-math.js', 'payroll-math.js'],
]) {
  await build({
    configFile: false,
    ssr: { noExternal: true },
    build: {
      ssr: source,
      target: 'node24',
      outDir: 'dist-server',
      emptyOutDir: file === 'webauthn.mjs',
      rolldownOptions: { output: { entryFileNames: file, codeSplitting: false } },
    },
  })
}
