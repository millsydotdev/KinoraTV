import java.nio.file.*;
import java.security.*;
import java.util.*;
import java.util.zip.ZipFile;
import java.io.*;

class SignAndroidUpdate {
  static void requireExactSignerDigest(String output,String certHash) {
    var signerDigest=java.util.regex.Pattern.compile("^(?:Signer #1 |V2 Signer: )certificate SHA-256 digest: ([0-9a-f]{64})$", java.util.regex.Pattern.CASE_INSENSITIVE);
    List<String> actualDigests=new ArrayList<>();
    for(String line:output.lines().toList()) {
      String observed=line.trim();
      if(!observed.toLowerCase(Locale.ROOT).contains("certificate sha-256 digest")) continue;
      var match=signerDigest.matcher(observed);
      if(!match.matches())throw new SecurityException("Expected one exact APK signing certificate");
      actualDigests.add(match.group(1).toLowerCase(Locale.ROOT));
    }
    if(!actualDigests.equals(List.of(certHash)))throw new SecurityException("APK signed identity does not match release signing certificate");
  }
  static void selfTestSignerOutput() {
    String digest="fbe19e9c46ff65909e327d20b5eba466b9d4e9afa8fc094064599f3149abde0f";
    String conventional="Signer #1 certificate DN: C=US, O=Android, CN=Android Debug\n"+
      "Signer #1 certificate SHA-256 digest: "+digest+"\n"+
      "Signer #1 certificate SHA-1 digest: f927f7c6202ba9550b5b8fe523625240c34e92b4\n"+
      "Signer #1 certificate MD5 digest: 0217fb093e7f18b9a80310c2f07cc82d\n";
    requireExactSignerDigest(conventional,digest);
    requireExactSignerDigest(conventional.replace("\n","\r\n"),digest);
    String v2Digest="5c916e85074d2308abbd4c0ac6f8f44ad24a512d33d5ca17a27a12e7b198f021";
    String exactV2="V2 Signer: certificate DN: CN=Android Debug, O=Android, C=US\n"+
      "V2 Signer: certificate SHA-256 digest: "+v2Digest+"\n"+
      "V2 Signer: certificate SHA-1 digest: 6c97fc479922c7c61d364f02c1d72d6913384ff2\n"+
      "V2 Signer: certificate MD5 digest: 9953ab0fe01a6b2ef95ab7a06c0b0b0e\n";
    requireExactSignerDigest(exactV2,v2Digest);
    requireExactSignerDigest(exactV2.replace("\n","\r\n"),v2Digest);
    for(String invalid:List.of("",conventional.replace(digest,digest.substring(1)),
      conventional.replace(digest,digest+"0"),conventional+conventional,
      conventional+"Signer #2 certificate SHA-256 digest: "+digest+"\n",
      conventional.replace(digest,"b".repeat(64)))) {
      boolean refused=false;
      try { requireExactSignerDigest(invalid,digest); } catch(SecurityException expected) { refused=true; }
      if(!refused)throw new IllegalStateException("Invalid numbered APK signer output was accepted");
    }
    for(String invalid:List.of(exactV2+exactV2,exactV2+conventional.replace(digest,v2Digest),
      exactV2.replace("V2 Signer:","V3 Signer:"),exactV2.replace("V2 Signer:","Source Stamp Signer"),
      exactV2.replace(v2Digest,v2Digest+"0"),exactV2.replace(v2Digest,"b".repeat(64)),
      exactV2+"Unknown certificate SHA-256 digest: malformed\n")) {
      boolean refused=false;
      try { requireExactSignerDigest(invalid,v2Digest); } catch(SecurityException expected) { refused=true; }
      if(!refused)throw new IllegalStateException("Invalid V2 APK signer output was accepted");
    }
    System.out.println("Signer digest parser self-test passed (historical diagnostic format, not APK signature proof)");
  }
  public static void main(String[] args) throws Exception {
    if(args.length==1 && args[0].equals("--self-test-signer-output")) { selfTestSignerOutput(); return; }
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
    if(length<1 || length>700L*1024*1024)throw new IllegalArgumentException("Wrong APK size: "+length+" bytes; allowed 1.."+(700L*1024*1024));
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
      if(tool.waitFor()!=0) throw new SecurityException("APK signature verification command failed");
      requireExactSignerDigest(output,certHash);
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
