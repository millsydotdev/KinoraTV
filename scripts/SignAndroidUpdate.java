import java.nio.file.*;
import java.security.*;
import java.util.*;
import java.util.zip.ZipFile;
import java.io.*;

class SignAndroidUpdate {
  public static void main(String[] args) throws Exception {
    if(args.length!=4) throw new IllegalArgumentException("Expected app version apk apksigner");
    String app=args[0],version=args[1];
    boolean tv=app.equals("tv");
    if(!tv && !app.equals("remote")) throw new IllegalArgumentException("Unknown app");
    String label=tv?"KinoraTV":"KinoraRemote", packageName="io.github.millsydotdev.kinora"+(tv?"":".remote");
    int radix=tv?1000:100;
    if(!version.matches("(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)")) throw new IllegalArgumentException("Invalid version");
    String[] v=version.split("\\.");
    long major=Long.parseLong(v[0]),minor=Long.parseLong(v[1]),patch=Long.parseLong(v[2]);
    long code=major*radix*radix+minor*radix+patch;
    if(major>2100000000L/radix/radix || minor>=radix || patch>=radix || code<1 || code>2100000000L) throw new IllegalArgumentException("Invalid code");
    Path apk=Path.of(args[2]);
    String filename=label+"_"+version+(tv?"_android-universal.apk":"_android.apk");
    if(!apk.getFileName().toString().equals(filename)) throw new IllegalArgumentException("Wrong APK identity");
    long length=Files.size(apk);
    if(length<1 || length>700L*1024*1024)throw new IllegalArgumentException("Wrong APK size");
    Set<String> abis=new TreeSet<>();
    try(ZipFile zip=new ZipFile(apk.toFile())) { zip.stream().filter(e->e.getName().matches("lib/[^/]+/[^/]+\\.so")).forEach(e->abis.add(e.getName().split("/")[1])); }
    if(!abis.equals(tv?Set.of("armeabi-v7a","arm64-v8a","x86","x86_64"):Set.of()))throw new IllegalArgumentException("Wrong APK ABIs");
    MessageDigest sha=MessageDigest.getInstance("SHA-256");
    try(InputStream in=Files.newInputStream(apk)) {byte[] buffer=new byte[32768];for(int n;(n=in.read(buffer))>=0;)sha.update(buffer,0,n);}
    String hash=HexFormat.of().formatHex(sha.digest());
    char[] storePass=Objects.requireNonNull(System.getenv("ANDROID_KEYSTORE_PASSWORD")).toCharArray(), keyPass=Objects.requireNonNull(System.getenv("ANDROID_KEY_PASSWORD")).toCharArray();
    try {
      KeyStore store=KeyStore.getInstance(new File(Objects.requireNonNull(System.getenv("ANDROID_KEYSTORE_PATH"))),storePass);
      String alias=Objects.requireNonNull(System.getenv("ANDROID_KEY_ALIAS"));
      var certificate=store.getCertificate(alias);
      PrivateKey key=(PrivateKey)store.getKey(alias,keyPass);
      String certHash=HexFormat.of().formatHex(sha.digest(certificate.getEncoded()));
      Process tool=new ProcessBuilder(args[3],"verify","--print-certs",apk.toString()).redirectErrorStream(true).start();
      String output=new String(tool.getInputStream().readAllBytes(),java.nio.charset.StandardCharsets.UTF_8);
      if(tool.waitFor()!=0 || !output.toLowerCase(Locale.ROOT).contains("signer #1 certificate sha-256 digest: "+certHash) || output.toLowerCase(Locale.ROOT).contains("signer #2 certificate sha-256 digest:")) throw new SecurityException("APK signed identity does not match release signing certificate");
      String payload=String.join("\n","KINORA-ANDROID-UPDATE-1",packageName,version,Long.toString(code),Long.toString(length),hash,filename,"direct","24",abis.isEmpty()?"none":String.join(",",abis),certHash,"");
      byte[] bytes=payload.getBytes(java.nio.charset.StandardCharsets.UTF_8);
      String algorithm=switch(key.getAlgorithm()){case "RSA" -> "SHA256withRSA"; case "EC" -> "SHA256withECDSA"; default -> throw new SecurityException("Unsupported key algorithm");};
      var signing=Signature.getInstance(algorithm); signing.initSign(key); signing.update(bytes); byte[] signature=signing.sign();
      var verification=Signature.getInstance(algorithm); verification.initVerify(certificate); verification.update(bytes);
      if(!verification.verify(signature))throw new SecurityException("Manifest signature self-verification failed");
      String envelope=Base64.getEncoder().encodeToString(bytes)+"\n"+Base64.getEncoder().encodeToString(signature)+"\n";
      Files.writeString(apk.resolveSibling(label+"_android-update.sig"),envelope,StandardOpenOption.CREATE_NEW);
      System.out.println("Signed direct Android manifest for "+packageName+" "+version);
    } finally {Arrays.fill(storePass,'\0');Arrays.fill(keyPass,'\0');}
  }
}
