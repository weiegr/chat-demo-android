package xyz.app566512.apidemo;

import android.content.Context;
import android.net.Uri;
import android.util.Base64;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;

import org.json.JSONArray;

import java.io.DataInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import java.util.zip.CRC32;

/** 只保存已提交的附件。单一写入队列，临时文件与成品在同一目录，进程中断不会发布半个视频。 */
final class AttachmentMirror {
    static final String PATH = "/__attachment_mirror__";
    private static AttachmentMirror instance;
    private final File directory;
    private final File partial;
    private final CRC32 crc = new CRC32();
    private RandomAccessFile output;
    private File target;
    private String token;
    private long remaining;

    static synchronized AttachmentMirror get(Context context) {
        if (instance == null) {
            instance = new AttachmentMirror(context.getApplicationContext());
        }
        return instance;
    }

    private AttachmentMirror(Context context) {
        File baseDir = context.getNoBackupFilesDir();
        if (baseDir == null) {
            baseDir = context.getFilesDir();
        }
        directory = new File(baseDir, "attachment-mirror");
        partial = new File(directory, "pending");
        partial.delete();
    }

    // 导入的 id 可以含斜杠、非 ASCII 字符等，不能直接当作文件名。
    private File file(String id) throws Exception {
        byte[] hash = MessageDigest.getInstance("SHA-256").digest(id.getBytes(StandardCharsets.UTF_8));
        return new File(directory, Base64.encodeToString(hash, Base64.NO_WRAP | Base64.NO_PADDING | Base64.URL_SAFE));
    }

    synchronized String begin(String id, String type, long size) {
        cancel();
        try {
            if (size < 0 || (!directory.isDirectory() && !directory.mkdir())) {
                return null;
            }
            target = file(id);
            output = new RandomAccessFile(partial, "rw");
            output.setLength(0);
            output.writeInt(0); // 完成时填入 CRC32
            output.writeLong(size);
            output.writeUTF(type);
            remaining = size;
            crc.reset();
            token = UUID.randomUUID().toString();
            return token;
        } catch (Exception error) {
            cancel();
            return null;
        }
    }

    synchronized boolean append(String key, String data) {
        if (token == null || !token.equals(key)) {
            return false;
        }
        try {
            byte[] bytes = Base64.decode(data, Base64.NO_WRAP);
            if (bytes.length > remaining) {
                throw new IOException();
            }
            output.write(bytes);
            remaining -= bytes.length;
            crc.update(bytes);
            return true;
        } catch (Exception error) {
            cancel();
            return false;
        }
    }

    synchronized boolean finish(String key, boolean commit) {
        if (token == null || !token.equals(key)) {
            return false;
        }
        try {
            if (!commit || remaining != 0) {
                return false;
            }
            output.seek(0);
            output.writeInt((int) crc.getValue());
            output.close();
            return partial.renameTo(target);
        } catch (IOException error) {
            return false;
        } finally {
            cancel();
        }
    }

    private void cancel() {
        if (output != null) {
            try {
                output.close();
            } catch (IOException ignored) {
            }
            partial.delete();
        }
        output = null;
        token = null;
        target = null;
    }

    synchronized boolean delete(String ids) {
        try {
            boolean ok = true;
            if (ids == null) {
                cancel();
                File[] entries = directory.listFiles();
                if (entries == null) {
                    return !directory.exists();
                }
                for (File entry : entries) {
                    ok &= entry.delete();
                }
            } else {
                JSONArray list = new JSONArray(ids);
                for (int i = 0; i < list.length(); i++) {
                    File entry = file(list.getString(i));
                    if (entry.equals(target)) {
                        cancel();
                    }
                    ok &= !entry.exists() || entry.delete();
                }
            }
            return ok;
        } catch (Exception error) {
            return false;
        }
    }

    synchronized String missing(String ids) {
        try {
            JSONArray list = new JSONArray(ids);
            JSONArray missing = new JSONArray();
            for (int i = 0; i < list.length(); i++) {
                String id = list.getString(i);
                if (!file(id).isFile()) {
                    missing.put(id);
                }
            }
            return missing.toString();
        } catch (Exception error) {
            return null;
        }
    }

    // 在 WebView 的拦截线程校验，避免经同步桥传回整份 Base64。只接收带自定义头的子请求。
    WebResourceResponse serve(WebResourceRequest request) {
        if (request.isForMainFrame() || !"GET".equals(request.getMethod())) {
            return null;
        }
        for (Map.Entry<String, String> header : request.getRequestHeaders().entrySet()) {
            if ("X-Abyss-Attachment".equalsIgnoreCase(header.getKey())) {
                try {
                    return open(file(Uri.decode(header.getValue())));
                } catch (Exception ignored) {
                    return null;
                }
            }
        }
        return null;
    }

    private WebResourceResponse open(File file) throws IOException {
        FileInputStream stream = new FileInputStream(file);
        try {
            DataInputStream input = new DataInputStream(stream);
            int expected = input.readInt();
            long size = input.readLong();
            String type = input.readUTF();
            long start = stream.getChannel().position();
            if (size < 0 || stream.getChannel().size() - start != size) {
                throw new IOException();
            }
            CRC32 checksum = new CRC32();
            byte[] buffer = new byte[65536];
            for (int n; (n = stream.read(buffer)) != -1;) {
                checksum.update(buffer, 0, n);
            }
            if ((int) checksum.getValue() != expected) {
                throw new IOException();
            }
            stream.getChannel().position(start);
            Map<String, String> headers = new HashMap<>();
            headers.put("Cache-Control", "no-store");
            headers.put("X-Content-Type-Options", "nosniff");
            headers.put("X-Abyss-Type", Uri.encode(type));
            // WebView 会从流中推导 Content-Length，再设置一次会合并成逗号分隔的两个值。
            headers.put("X-Abyss-Size", Long.toString(size));
            return new WebResourceResponse("application/octet-stream", null, 200, "OK", headers, stream);
        } catch (IOException | RuntimeException error) {
            stream.close();
            throw error;
        }
    }
}
