# Prettier-doc

This is a vendored copy of parts of https://github.com/prettier/prettier as of commit 384e2b49594ea1584a125bb7fc8d2afe6414a400. Most of the files here are based on files in the `src/document` directory of that repository, e.g. see the original [printer.js](https://github.com/prettier/prettier/blob/384e2b49594ea1584a125bb7fc8d2afe6414a400/src/document/printer.js).

See [PR #834](https://github.com/DesModder/DesModder/pull/834) for more context. The motivation was to allow updating the Prettier we use for formatting without affecting Text Mode.

There has been some modification of this vendored copy since then, to improve ergonomics with TypeScript.

Documentation about the commands, including the distinction between `line`, `softline`, and `hardline` are available at [commands.md](./commands.md).
