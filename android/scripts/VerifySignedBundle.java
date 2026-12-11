import java.io.InputStream;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.cert.X509Certificate;
import java.util.HexFormat;
import java.util.Locale;
import java.util.jar.JarEntry;
import java.util.jar.JarFile;

/** Reads every payload entry, forcing JAR signature verification, and pins its signer. */
class VerifySignedBundle {
    public static void main(String[] args) throws Exception {
        if (args.length != 2) throw new IllegalArgumentException("Expected bundle path and public certificate SHA-256.");
        String expected = args[1].replace(":", "").toUpperCase(Locale.ROOT);
        if (!expected.matches("[0-9A-F]{64}")) throw new IllegalArgumentException("Invalid certificate fingerprint.");
        int verifiedEntries = 0;
        try (JarFile jar = new JarFile(Path.of(args[0]).toFile(), true)) {
            var entries = jar.entries();
            byte[] buffer = new byte[65536];
            while (entries.hasMoreElements()) {
                JarEntry entry = entries.nextElement();
                if (entry.isDirectory()) continue;
                try (InputStream stream = jar.getInputStream(entry)) {
                    while (stream.read(buffer) != -1) { /* Triggers digest and signature checks. */ }
                }
                String name = entry.getName().toUpperCase(Locale.ROOT);
                boolean signatureMetadata = name.equals("META-INF/MANIFEST.MF")
                        || (name.startsWith("META-INF/") && !name.substring(9).contains("/")
                        && (name.endsWith(".SF") || name.endsWith(".RSA") || name.endsWith(".DSA") || name.endsWith(".EC")));
                if (signatureMetadata) continue;
                var signers = entry.getCodeSigners();
                if (signers == null || signers.length != 1) throw new SecurityException("Unsigned or multiply signed bundle payload.");
                var certificate = (X509Certificate) signers[0].getSignerCertPath().getCertificates().get(0);
                certificate.checkValidity();
                String actual = HexFormat.of().withUpperCase().formatHex(MessageDigest.getInstance("SHA-256").digest(certificate.getEncoded()));
                if (!expected.equals(actual)) throw new SecurityException("Bundle signer differs from pinned certificate.");
                verifiedEntries++;
            }
        }
        if (verifiedEntries == 0) throw new SecurityException("Empty or unsigned bundle.");
        System.out.println("Verified " + verifiedEntries + " bundle payload entries against the pinned certificate.");
    }
}

