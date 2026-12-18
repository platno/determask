# Releasing

Only CI publishes, and only from a version tag whose commit is already on
`main`. `.github/workflows/release.yml` checks the tag against every
package's version, runs `pnpm check` and `pnpm verify:pack`, packs with
pnpm and publishes the tarballs with npm and
[provenance](https://docs.npmjs.com/generating-provenance-statements).
`publishConfig.provenance` is on in every package, so a publish from a
laptop fails instead of shipping a tarball nobody can trace.

All six packages (`core`, `pack-core`, `pack-vi`, `pack-sr`, `pack-sg`,
`pack-my`) share one version and are released together.

## One-time setup (the owner)

1. **npm organisation.** The packages live in the owner's npm organisation
   `platno` (free for public packages), which owns the `@platno` scope and
   will hold the owner's other public packages too; create it on npmjs.com
   if it does not exist yet. Use an npm
   account with two-factor authentication on. Do not turn on an
   organisation policy that forbids tokens before the first release: the
   first release publishes with one.
2. **A GitHub environment.** Repository *Settings → Environments → New
   environment* named `npm`. Add yourself as a required reviewer, so each
   publish waits for your approval. Under *Deployment branches and tags*,
   allow tags matching `v*` only.
3. **Protect the tags.** *Settings → Rules → Rulesets → New tag ruleset*
   for `v*`: restrict creation, update and deletion to yourself, so nobody
   else can trigger a release.

## The first release (0.1.0-alpha.0): a temporary token

npm's trusted publishing cannot create a package; a package must exist
before a trusted publisher can be attached to it. The first release
therefore uses a short-lived token, deleted right after.

1. On npmjs.com: *Access Tokens → Generate New Token → Granular Access
   Token*.
   - *Packages and scopes*: **Read and write**, on the `@platno` scope
     if the list offers it, otherwise *All packages*.
   - *Bypass 2FA*: **on**. CI cannot answer a 2FA prompt. npm removes
     direct publishing with such tokens in January 2027
     ([npm's token docs](https://docs.npmjs.com/about-access-tokens)), so
     the first release must go out before then.
   - *Expiration*: the shortest the form allows that covers the release
     day.
2. Add it to the `npm` environment (not the repository) as the secret
   `NPM_TOKEN`.
3. Release as described under *Every release* below.
4. Delete the token on npmjs.com and the `NPM_TOKEN` secret on GitHub.

## The second release: move to trusted publishing

A new trusted publisher expires unless a publish succeeds through it
within two days
([npm's trusted publishing docs](https://docs.npmjs.com/trusted-publishers)),
so set them up on the day of the second release, right before pushing its
tag.

1. For **each** of the six packages, on npmjs.com open the package's
   *Settings → Trusted publisher → GitHub Actions* and enter organisation
   `platno`, repository `determask`, workflow `release.yml`, environment
   `npm`. Under *Allowed actions*, allow **`npm publish`**. Trusted
   publishers created after 3 September 2026 allow only staged publishing
   (`npm stage publish`) unless you tick it, and the workflow publishes
   directly. Your approval of the `npm` environment is the human gate.

   With npm 11.15.0 or later on your machine, the same from the terminal
   (it asks for 2FA):

   ```sh
   for p in core pack-core pack-vi pack-sr pack-sg pack-my; do
     npm trust github "@platno/determask-$p" --file release.yml --repo platno/determask --env npm --allow-publish
   done
   ```

2. Release as described under *Every release*. The workflow
   authenticates with its OIDC identity; it needs no change.

## Every release

1. Open a PR that sets the new version in all five
   `packages/*/package.json` files and moves the `CHANGELOG.md` entry from
   "unreleased" to today's date, listing what merged since the last
   release. Merge it once CI is green.
2. Tag that commit on `main` and push the tag:

   ```sh
   git fetch origin
   git tag -a v0.1.0-alpha.0 -m "v0.1.0-alpha.0" origin/main
   git push origin v0.1.0-alpha.0
   ```

3. In *Actions → Release*, check the run and approve the `npm`
   deployment.
4. Verify:

   ```sh
   npm view @platno/determask-core@alpha version
   mkdir /tmp/dm && cd /tmp/dm && npm init -y >/dev/null
   npm install @platno/determask-core@alpha @platno/determask-pack-core@alpha
   npm audit signatures   # provenance and registry signatures
   ```

   Each package page on npmjs.com shows a provenance section that links
   the commit and the workflow run.
5. Create a GitHub release from the tag, with the changelog entry as its
   text.

A pre-release version (`0.1.0-alpha.0`, `0.2.0-rc.1`) is published under
its identifier as the dist-tag (`alpha`, `rc`), so a plain
`npm install @platno/determask-core` never installs it. A version without a
pre-release part is published as `latest`.

## When something goes wrong

- **A publish failed half-way.** Re-run the workflow. Versions already on
  npm are skipped.
- **A bad version is out.** Do not unpublish. Publish a fixed version and
  deprecate the bad one:
  `npm deprecate @platno/determask-core@0.1.0-alpha.0 "use 0.1.0-alpha.1"`.
- **The tag points at the wrong commit.** The workflow refuses a commit
  that is not on `main`. If the commit is on `main` but wrong, and nothing
  has been published yet, delete the tag (`git push origin :refs/tags/v…`)
  and tag again.
