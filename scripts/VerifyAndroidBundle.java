import java.io.*;
import java.util.*;
import java.security.*;
import java.util.jar.*;
import java.security.cert.Certificate;
class VerifyAndroidBundle {
  public static void main(String[] args) throws Exception {
    if(args.length!=2)throw new IllegalArgumentException("Expected AAB and APK signer SHA256");
    if(!args[1].matches("[a-f0-9]{64}"))throw new IllegalArgumentException("Invalid signing cert digest");
    var sha=MessageDigest.getInstance("SHA-256");
    var names=new HashSet<String>();
    int signed=0;
    try(var jar=new JarFile(new File(args[0]),true)) {
      var entries=jar.entries();
      byte[] buf=new byte[32768];
      while(entries.hasMoreElements()) {
        var entry=entries.nextElement();
        if(!names.add(entry.getName()))throw new SecurityException("Duplicate AAB entry");
        if(entry.isDirectory())continue;
        try(var in=jar.getInputStream(entry)){ while(in.read(buf)>=0) {} }
        String upper=entry.getName().toUpperCase(Locale.ROOT);
        if(upper.matches("META-INF/[^/]+\\.(SF|RSA|DSA|EC)")||upper.equals("META-INF/MANIFEST.MF"))continue;
        var signers=entry.getCodeSigners();
        if(signers==null||signers.length!=1)throw new SecurityException("AAB has unsigned or multiply signed content");
        Certificate leaf=signers[0].getSignerCertPath().getCertificates().get(0);
        if(!HexFormat.of().formatHex(sha.digest(leaf.getEncoded())).equals(args[1]))throw new SecurityException("AAB signer differs from direct release APK");
        signed++;
      }
    }
    if(signed==0)throw new SecurityException("AAB contains no signed payload");
    System.out.println("Verified signed store AAB content and exact APK signer");
  }
}
