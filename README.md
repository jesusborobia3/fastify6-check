# fastify6-check

Find the Fastify plugins in your `node_modules` that will stop your app from starting on Fastify 6.

Most plugins are wrapped in `fastify-plugin` with metadata like `{ fastify: '5.x' }`. While Fastify 6 is in alpha, Fastify lets those plugins load anyway (see `checkVersion` in [`lib/plugin-utils.js`](https://github.com/fastify/fastify/blob/main/lib/plugin-utils.js)). On the final `6.0.0`, any plugin whose range excludes 6 throws on `register`:

```
FST_ERR_PLUGIN_VERSION_MISMATCH: fastify-plugin: @fastify/cors - expected '5.x' fastify version, '6.0.0' is installed
```

That means trying the alpha won't show you the problem. This tool reads the range each installed plugin actually declares, in its published code, and checks it against `6.0.0`.

It also flags:

- plugins whose range already excludes the Fastify you have installed. These throw today: `oas-fastify` and `fastify-aws-sns` still declare `4.x` and fail on Fastify 5.12.8, even though both are still listed in the official ecosystem page;
- plugins whose `peerDependencies.fastify` excludes 6, which makes `npm install` fail with `ERESOLVE`;
- media type keys in your own `body.content` and `response[code].content` schemas that Fastify 6 rejects at startup, or that Fastify 5 ignores today (see [below](#media-type-keys)).

## Usage

```sh
npx github:jesusborobia3/fastify6-check            # scans ./node_modules
npx github:jesusborobia3/fastify6-check path/to/app --format json
npx github:jesusborobia3/fastify6-check path/to/app --format markdown --all
npx github:jesusborobia3/fastify6-check --target 6.1.0 --fail-on error
```

You need Node 18 or newer. It has no dependencies and works with npm, Yarn and pnpm installs that use `node_modules`. Transitive plugins are reported too.

With Yarn Plug'n'Play (`.pnp.cjs` but no `node_modules`), the check exits with code 2.
To run it, set [`nodeLinker: node-modules`](https://yarnpkg.com/configuration/yarnrc#nodeLinker) in `.yarnrc.yml` and run `yarn install`.
[`yarn unplug`](https://yarnpkg.com/cli/unplug) only unpacks selected packages; it doesn't create the `node_modules` tree the check needs.

| Status | Meaning |
|---|---|
| `BREAKS` | No declared range accepts the target: `register` throws |
| `PEER-ONLY` | The code will load, but the peer range makes `npm install` fail |
| `OK` | A declared range accepts the target |
| `UNCHECKED` | The plugin declares no range, so Fastify won't check it |

`OK` only means Fastify will agree to load the plugin. It says nothing about the API changes in Fastify 6.

## Media type keys

The [V6 migration guide](https://github.com/fastify/fastify/blob/main/docs/Guides/Migration-Guide-V6.md) has one breaking change so far: the keys of per-content-type schemas. It is on Fastify's `main` and not in `6.0.0-alpha.7`. Part of it matters on Fastify 5 too, because a key that isn't written in its exact form is ignored without an error. I ran each case on 5.12.10 and on `main` (20 Dec 2026), sending `application/json`:

| Key | Fastify 5.12.10 | Fastify `main` |
|---|---|---|
| `application/json; charset=utf-8`, `Application/JSON` | Ignored: the body is not validated, and the response schema is not applied | Applied |
| `*/*` in a body | Ignored | Throws at startup |
| `*/*` in a response | Applied | Applied |
| `application/*`, `image/*` | Ignored | Throws at startup |
| `json` | Ignored | Throws at startup |
| `application/json` and `Application/JSON` together | Only the exact one is used | Throws at startup |

The usual case is a wildcard written for the OpenAPI docs, such as `'image/*'` on a route that returns files. List the exact types instead.

The check reads object literals in your `.js` and `.ts` files, outside `node_modules`, `dist`, `build` and tests. It does not follow variables, spreads or schemas built by a function. Keys that Fastify 6 rejects are errors, and keys that it starts applying are warnings; both count for `--fail-on`.

## GitHub Action

```yaml
- run: npm ci
- uses: jesusborobia3/fastify6-check@v0
  with:
    fail-on: none   # error | warning | none
```

Each plugin problem shows up as an annotation on the line of `package.json` that declares it, and each media type key on its own line.

## How it works

For each package under `node_modules` that depends on `fastify-plugin` or `fastify` (or has `fastify` in its name), it reads the `.js`, `.cjs` and `.mjs` files, skipping `test/`, `example/`, `docs/` and nested `node_modules`. In those files it looks for `fastify: '<range>'`. The semver matcher is built in, and its tests compare it against the `semver` package, which is the one Fastify uses.

False positives are possible if a plugin has an unrelated `fastify: '…'` string in its runtime code. In that case run your app on Fastify 6 to confirm before you replace anything. Please open an issue with the package name.

## Ecosystem index

`data/index.json` covers every plugin listed in Fastify's [Ecosystem.md](https://github.com/fastify/fastify/blob/main/docs/Guides/Ecosystem.md) (60 core, 122 community). Each week a workflow:

1. downloads the tarball of each plugin's latest npm version and reads its declared range with the same code the CLI uses;
2. installs each plugin next to `fastify@next` on Node 22 and registers it twice: once as is (during the alpha Fastify lets 5.x plugins through) and once with `app.version` reported as `6.0.0`, which is what the final release will check against;
3. watches `lib/plugin-utils.js`, the V6 migration guide and the `latest` tag, and opens an issue if one of them changes.

First run (11 Dec 2026, `fastify@6.0.0-alpha.7`): 52 of 60 core plugins and 74 of 122 community plugins declare a range that excludes 6.0.0. Six community plugins already exclude Fastify 5. In a load test of 44 plugins, every one of the 32 that the static scan marks as `BREAKS` threw `FST_ERR_PLUGIN_VERSION_MISMATCH` on the simulated 6.0.0.

The table is published at <https://jesusborobia3.github.io/fastify6-check/>, with one anchor per plugin (`#fastify-cors` for `@fastify/cors`; the CLI prints that link for every plugin that breaks) and an [RSS feed](https://jesusborobia3.github.io/fastify6-check/feed.xml) of verdict changes between weekly runs, for example when a community plugin ships a release that accepts Fastify 6.

```sh
node index/build.js          # static scan -> data/index.json
node index/probe.js --limit 20   # load test (needs Node 22) -> data/probe.json
node index/build.js          # merge
node index/site.js           # -> site/
```

## License

MIT. Not affiliated with the Fastify project.
