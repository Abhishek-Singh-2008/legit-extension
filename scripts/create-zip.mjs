import fs from "fs";
import path from "path";
import { execSync } from "child_process";

// Packages dist/ into legit-v<version>.zip with manifest.json at the ZIP root.
// The same file is used for the Chrome Web Store upload and for direct downloads.

const root = process.cwd();
const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
const version = manifest.version;
const zipName = `legit-v${version}.zip`;
const zipPath = path.join(root, zipName);
const distDir = path.join(root, "dist");

console.log("Packaging Chrome Extension...");

// Ensure a build exists
if (!fs.existsSync(path.join(distDir, "manifest.json"))) {
  console.log("Building project first...");
  execSync("npm run build", { stdio: "inherit" });
}

if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);

// Compress dist contents (not the folder itself) so manifest.json is at the ZIP root
execSync(
  `powershell -Command "Compress-Archive -Path '${distDir}\\*' -DestinationPath '${zipPath}' -Force"`,
  { stdio: "inherit" }
);

const sizeKb = (fs.statSync(zipPath).size / 1024).toFixed(1);
console.log(`✓ ZIP created: ${zipName} (${sizeKb} KB)`);
console.log("  -> Upload it at https://chrome.google.com/webstore/devconsole");
