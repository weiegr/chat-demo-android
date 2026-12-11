package xyz.app566512.apidemo;

import android.content.Context;
import android.content.pm.PackageManager;
import android.util.Log;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

/** 本机诊断记录。所有文件操作跨 Activity 在同一队列串行执行。 */
final class DiagnosticLog {
    private static final int FILE_COUNT = 5;
    private static final long MAX_FILE_BYTES = 1024 * 1024;
    private static final ThreadPoolExecutor IO = new ThreadPoolExecutor(
            0, 1, 20, TimeUnit.SECONDS, new ArrayBlockingQueue<>(128),
            task -> new Thread(task, "abyss-diagnostics"));

    private final File directory;
    private final String version;

    DiagnosticLog(Context context) {
        directory = new File(context.getNoBackupFilesDir(), "diagnostics");
        String appVersion = null;
        try {
            appVersion = context.getPackageManager().getPackageInfo(context.getPackageName(), 0).versionName;
        } catch (PackageManager.NameNotFoundException ignored) {
        }
        version = appVersion;
    }

    static boolean enqueue(Runnable task) {
        try {
            IO.execute(task);
            return true;
        } catch (RejectedExecutionException ignored) {
            return false;
        }
    }

    void recordWebEvent(String event, int status, int durationMs) {
        if (event == null || event.length() > 24) {
            return;
        }
        switch (event) {
            case "app_start":
            case "render_error":
            case "script_error":
            case "unhandled_rejection":
            case "storage_error":
            case "session_read_error":
            case "session_write_error":
            case "api_network_error":
            case "api_http_error":
            case "api_stream_error":
            case "session_store_empty":
            case "mirror_error":
            case "storage_memory_mode":
            case "storage_usage":
            case "log_export":
            case "log_export_error":
                record(event, "webview", status, durationMs, 0);
                break;
            default:
                break;
        }
    }

    void recordNativeEvent(String event, int androidSdk) {
        record(event, "android", 0, 0, androidSdk);
    }

    private void record(String event, String source, int status, int durationMs, int androidSdk) {
        String time = Instant.now().toString();
        enqueue(() -> {
            try {
                JSONObject entry = new JSONObject();
                entry.put("time", time);
                entry.put("event", event);
                entry.put("source", source);
                if (version != null) {
                    entry.put("version", version);
                }
                if (status >= 100 && status < 600) {
                    entry.put("status", status);
                }
                if (durationMs > 0 && durationMs <= 86_400_000) {
                    entry.put("durationMs", durationMs);
                }
                if (androidSdk > 0) {
                    entry.put("androidSdk", androidSdk);
                }
                append((entry + "\n").getBytes(StandardCharsets.UTF_8));
            } catch (IOException | JSONException ignored) {
                Log.w("AbyssDiagnostics", "Could not append a diagnostic record");
            }
        });
    }

    private File file(int index) {
        return new File(directory, "diagnostics-" + index + ".jsonl");
    }

    private void append(byte[] line) throws IOException {
        if (!directory.isDirectory() && !directory.mkdirs()) {
            throw new IOException("Diagnostic directory unavailable");
        }
        File current = file(0);
        if (current.length() + line.length > MAX_FILE_BYTES) {
            File oldest = file(FILE_COUNT - 1);
            if (oldest.exists() && !oldest.delete()) {
                throw new IOException("Could not remove oldest diagnostic file");
            }
            for (int index = FILE_COUNT - 2; index >= 0; index--) {
                File older = file(index);
                if (older.exists() && !older.renameTo(file(index + 1))) {
                    throw new IOException("Could not rotate diagnostic file");
                }
            }
        }
        try (FileOutputStream output = new FileOutputStream(current, true)) {
            output.write(line);
        }
    }

    /** 在日志队列中调用，复制时各分卷保持稳定。 */
    void writeTo(OutputStream output) throws IOException {
        byte[] buffer = new byte[32 * 1024];
        for (int index = FILE_COUNT - 1; index >= 0; index--) {
            File part = file(index);
            if (!part.isFile()) {
                continue;
            }
            try (FileInputStream input = new FileInputStream(part)) {
                int count;
                while ((count = input.read(buffer)) != -1) {
                    output.write(buffer, 0, count);
                }
            }
        }
    }
}
