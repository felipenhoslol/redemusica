package app.redemusica.semnome;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "SaveImage")
public class SaveImagePlugin extends Plugin {
    private static final int MAX_BYTES = 20 * 1024 * 1024;
    private static final ExecutorService IO_POOL = Executors.newSingleThreadExecutor();

    @PluginMethod
    public void save(PluginCall call) {
        String rawData = call.getString("data");
        String remoteUrl = call.getString("url");
        String rawName = call.getString("filename", "imagem.png");
        String mimeType = call.getString("mimeType", "image/png");

        String safeName = (rawName == null ? "imagem.png" : rawName).replaceAll("[^a-zA-Z0-9._-]", "_");
        if (safeName.isEmpty() || safeName.startsWith(".")) safeName = "imagem.png";

        final String finalName = safeName;
        final String initialMime = (mimeType == null || mimeType.isEmpty()) ? "image/png" : mimeType;

        IO_POOL.execute(() -> {
            try {
                byte[] bytes;
                String resolvedMime = initialMime;
                if (rawData != null && !rawData.isEmpty()) {
                    int comma = rawData.indexOf(',');
                    String b64 = (rawData.startsWith("data:") && comma > 0) ? rawData.substring(comma + 1) : rawData;
                    bytes = Base64.decode(b64, Base64.DEFAULT);
                } else if (remoteUrl != null && remoteUrl.startsWith("https://")) {
                    HttpURLConnection conn = (HttpURLConnection) new URL(remoteUrl).openConnection();
                    conn.setConnectTimeout(15000);
                    conn.setReadTimeout(15000);
                    conn.setInstanceFollowRedirects(true);
                    int code = conn.getResponseCode();
                    if (code < 200 || code >= 300) throw new Exception("HTTP " + code);
                    String ct = conn.getContentType();
                    if (ct != null && ct.startsWith("image/")) resolvedMime = ct.split(";")[0].trim();
                    try (InputStream in = conn.getInputStream(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                        byte[] buf = new byte[8192];
                        int total = 0;
                        int n;
                        while ((n = in.read(buf)) != -1) {
                            total += n;
                            if (total > MAX_BYTES) throw new Exception("Image too large");
                            out.write(buf, 0, n);
                        }
                        bytes = out.toByteArray();
                    } finally {
                        conn.disconnect();
                    }
                } else {
                    call.reject("Missing image data or https url");
                    return;
                }

                Context ctx = getContext();
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentResolver resolver = ctx.getContentResolver();
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.Images.Media.DISPLAY_NAME, finalName);
                    values.put(MediaStore.Images.Media.MIME_TYPE, resolvedMime);
                    values.put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/Rede de Musica");
                    values.put(MediaStore.Images.Media.IS_PENDING, 1);

                    Uri uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
                    if (uri == null) throw new Exception("MediaStore insert failed");
                    try {
                        try (OutputStream out = resolver.openOutputStream(uri)) {
                            if (out == null) throw new Exception("Cannot open output stream");
                            out.write(bytes);
                            out.flush();
                        }
                        ContentValues done = new ContentValues();
                        done.put(MediaStore.Images.Media.IS_PENDING, 0);
                        resolver.update(uri, done, null, null);
                    } catch (Exception writeErr) {
                        resolver.delete(uri, null, null);
                        throw writeErr;
                    }
                    JSObject res = new JSObject();
                    res.put("saved", true);
                    res.put("uri", uri.toString());
                    call.resolve(res);
                } else {
                    File outFile = new File(ctx.getCacheDir(), finalName);
                    try (FileOutputStream out = new FileOutputStream(outFile)) {
                        out.write(bytes);
                        out.flush();
                    }
                    Uri uri = FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", outFile);
                    Intent send = new Intent(Intent.ACTION_SEND);
                    send.setType(resolvedMime);
                    send.putExtra(Intent.EXTRA_STREAM, uri);
                    send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    Intent chooser = Intent.createChooser(send, "Salvar ou compartilhar imagem");
                    chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    getActivity().runOnUiThread(() -> getActivity().startActivity(chooser));
                    JSObject res = new JSObject();
                    res.put("shared", true);
                    call.resolve(res);
                }
            } catch (Exception e) {
                call.reject(e.getMessage() != null ? e.getMessage() : "Save failed", e);
            }
        });
    }
}
