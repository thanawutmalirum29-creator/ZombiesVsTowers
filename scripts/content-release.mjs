import { createPrivateKey, createPublicKey, sign } from "node:crypto";
import { readFile, writeFile, rename, mkdir } from "node:fs/promises";
import { buildBattleKernel } from "./build-battle-kernel.mjs";
import { prepareManifest, verifyContentRelease } from "./content-manifest.mjs";
import { signingBytes, canonicalJSON, verifyEnvelope } from "../assets/content-loader/core.js";
import { CONTENT_PUBLIC_JWK } from "../assets/content-loader/trust.js";

const root = new URL("../", import.meta.url);
try {
  const action = process.argv[2];
  if (!["inspect", "sign", "verify"].includes(action) || process.argv.length !== 3) throw Error("Usage: node scripts/content-release.mjs inspect|sign|verify");
  await buildBattleKernel();
  if (action === "verify") {
    const release = await verifyContentRelease();
    console.log(`Verified signed content ${release.manifest.version}, sequence ${release.manifest.sequence}: ${release.files.length} files, ${release.totalBytes} bytes.`);
  } else {
    const manifest = await prepareManifest();
    if (action === "inspect") console.log(JSON.stringify({ ...manifest, packs: manifest.packs.map(({ files, ...pack }) => ({ ...pack, fileCount: files.length })) }, null, 2));
    else {
      let previousEnvelope;
      try { previousEnvelope = JSON.parse(await readFile(new URL("content/manifest.json", root), "utf8")); }
      catch (error) { if (error.code !== "ENOENT") throw Error("The existing manifest is malformed; restore it from version control before signing."); }
      if (previousEnvelope) {
        const previous = await verifyEnvelope(previousEnvelope);
        if (canonicalJSON(previous.manifest) !== canonicalJSON(manifest)
          && (manifest.sequence <= previous.manifest.sequence || manifest.version === previous.manifest.version)) {
          throw Error("Changed content requires both a higher sequence and a new content version. The previous signed release was preserved.");
        }
      }
      const keyFile = process.env.ZVT_CONTENT_SIGNING_KEY_FILE, passwordFile = process.env.ZVT_CONTENT_SIGNING_PASSWORD_FILE;
      if (!keyFile || !passwordFile) throw Error("The existing external encrypted content key and password-file paths are required. No key is created automatically.");
      let key;
      try {
        key = createPrivateKey({ key: await readFile(keyFile), format: "pem", passphrase: (await readFile(passwordFile, "utf8")).replace(/\r?\n$/, "") });
      } catch { throw Error("Cannot unlock the external content-signing key. No private values are printed."); }
      const publicKey = createPublicKey(key).export({ format: "jwk" });
      if (publicKey.kty !== "EC" || publicKey.crv !== "P-256" || publicKey.x !== CONTENT_PUBLIC_JWK.x || publicKey.y !== CONTENT_PUBLIC_JWK.y) {
        throw Error("Content signing identity does not match the pinned public key. Refusing to replace the identity.");
      }
      const signature = sign("sha256", signingBytes(manifest), { key, dsaEncoding: "ieee-p1363" }).toString("base64url");
      const envelope = { manifest, signature: { alg: "ES256", kid: CONTENT_PUBLIC_JWK.kid, value: signature } };
      await mkdir(new URL("content/", root), { recursive: true });
      const temporary = new URL("content/manifest.json.tmp", root);
      await writeFile(temporary, JSON.stringify(envelope, null, 2) + "\n");
      await rename(temporary, new URL("content/manifest.json", root));
      const release = await verifyContentRelease();
      console.log(`Signed and verified content ${manifest.version}, sequence ${manifest.sequence}, digest ${release.digest}. Only the public manifest and release metadata were written.`);
    }
  }
} catch (error) { console.error(error.message); process.exitCode = 1; }
