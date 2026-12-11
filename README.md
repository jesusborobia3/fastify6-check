# fastify6-check

Find the Fastify plugins in your `node_modules` that will stop your app from starting on Fastify 6.

Most plugins are wrapped in `fastify-plugin` with metadata like `{ fastify: '5.x' }`. While Fastify 6 is in alpha, Fastify lets those plugins load anyway (see `checkVersion` in [`lib/plugin-utils.js`](https://github.com/fastify/fastify/blob/main/lib/plugin-utils.js)). On the final `6.0.0`, any plugin whose range excludes 6 throws on `register`:

```
FST_ERR_PLUGIN_VERSION_MISMATCH: fastify-plugin: @fastify/cors - expected '5.x' fastify version, '6.0.0' is installed
```

That means trying the alpha won't show you the problem. This tool reads the range each installed plugin actually declares, in its published code, and checks it against `6.0.0`.

It also flags:

- plugins whose range already excludes the Fastify you have installed. These throw today: `oas-fastify` and `fastify-aws-sns` still declare `4.x` and fail on Fastify 5.12.8, even though both are still listed in the official ecosystem page;
- plugins whose `peerDependencies.fastify` excludes 6, which makes `npm install` fail with `ERESOLVE`.

## Usage

```sh
npx fastify6-check            # scans ./node_modules
npx fastify6-check path/to/app --format json
npx fastify6-check --target 6.1.0 --fail-on error
```

You need Node 18 or newer. It has no dependencies and works with npm, yarn and pnpm layouts. Transitive plugins are reported too.

| Status | Meaning |
|---|---|
| `BREAKS` | No declared range accepts the target: `register` throws |
| `PEER-ONLY` | The code will load, but the peer range makes `npm install` fail |
| `OK` | A declared range accepts the target |
| `UNCHECKED` | The plugin declares no range, so Fastify won't check it |

`OK` only means Fastify will agree to load the plugin. It says nothing about the API changes in Fastify 6.

## GitHub Action

```yaml
- run: npm ci
- uses: jesusborobia3/fastify6-check@v0
  with:
    fail-on: none   # error | warning | none
```

Each problem shows up as an annotation on the line of `package.json` that declares the plugin.

## How it works

For each package under `node_modules` that depends on `fastify-plugin` or `fastify` (or has `fastify` in its name), it reads the `.js`, `.cjs` and `.mjs` files, skipping `test/`, `example/`, `docs/` and nested `node_modules`. In those files it looks for `fastify: '<range>'`. The semver matcher is built in, and its tests compare it against the `semver` package, which is the one Fastify uses.

False positives are possible if a plugin has an unrelated `fastify: '…'` string in its runtime code. In that case run your app on Fastify 6 to confirm before you replace anything. Please open an issue with the package name.

## License

MIT. Not affiliated with the Fastify project.
