#!/usr/bin/env node
// Kept to syntax that old versions of Node can read, so they get this message and not a crash.
const major = Number(process.versions.node.split(".")[0]);
if (major < 22) {
  console.error(
    "Kibitzer needs Node.js 22 or newer, and this is " + process.version + ". Get it from https://nodejs.org",
  );
  process.exit(1);
}
import("../dist/server/cli.js").catch(function (error) {
  console.error(error);
  process.exit(1);
});
