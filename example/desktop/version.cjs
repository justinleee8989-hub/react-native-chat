/**
 * A desktop release version (1.0.0, 1.0.0-beta.5): what stage.cjs accepts, and what the packaging
 * and release scripts in desktop-updates check a staged package.json and a built app against.
 * CommonJS, so stage.cjs can require it and the ES module scripts can import it.
 */
const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z]+(?:[.-][0-9A-Za-z]+)*)?$/

module.exports = { versionPattern }
