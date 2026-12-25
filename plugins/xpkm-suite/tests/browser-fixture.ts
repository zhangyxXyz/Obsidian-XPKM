import assert from "node:assert/strict";
import { spawn } from "node:child_process";

export async function dumpDOM(profile: string, url: string): Promise<string> {
  const child = spawn(process.env.XPKM_TEST_CHROME!, ["--headless", "--disable-gpu", "--disable-extensions",
    "--no-first-run", "--disable-background-networking", "--disable-sync", "--no-default-browser-check",
    "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1", "--virtual-time-budget=15000",
    "--user-data-dir=" + profile, "--dump-dom", url], { windowsHide: true, timeout: 35000 });
  let output = "";
  child.stdout.setEncoding("utf8").on("data", data => output += data);
  child.stderr.resume();
  const code = await new Promise((resolve, reject) => { child.on("close", resolve); child.on("error", reject); });
  assert.equal(code, 0);
  return output;
}
