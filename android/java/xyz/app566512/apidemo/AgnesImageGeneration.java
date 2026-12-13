package xyz.app566512.apidemo;

import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebView;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

import javax.net.ssl.HttpsURLConnection;

/** Fixed-destination image request for the app origin. Reads the key from Android storage. */
final class AgnesImageGeneration {
    private static final String ENDPOINT = "https://apihub.agnes-ai.com/v1/images/generations";
    private static final int REQUEST_LIMIT = 36 * 1024 * 1024;
    private static final int RESPONSE_LIMIT = 24 * 1024 * 1024;

    private final ApiKeyStorage storage;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final ExecutorService workers = Executors.newFixedThreadPool(2);
    private final Set<Request> requests = new HashSet<>();

    AgnesImageGeneration(ApiKeyStorage storage) {
        this.storage = storage;
    }

    private static void closeQuietly(WebMessagePort port) {
        if (port == null) {
            return;
        }
        try {
            port.close();
        } catch (Throwable ignored) {
        }
    }

    void connect(WebView view, Uri origin, String requestId) {
        WebMessagePort[] ports = null;
        Request request = null;
        try {
            ports = view.createWebMessageChannel();
            if (ports == null || ports.length < 2 || ports[0] == null || ports[1] == null) {
                return;
            }
            request = new Request(ports[0]);
            requests.add(request);
            ports[0].setWebMessageCallback(request, ui);
            ui.postDelayed(request.expire, 10_000);
            view.postWebMessage(new WebMessage("chat-demo:image-generation:" + requestId,
                    new WebMessagePort[]{ports[1]}), origin);
        } catch (Throwable ignored) {
            if (request != null) {
                request.cancel();
            } else if (ports != null && ports.length > 0) {
                closeQuietly(ports[0]);
            }
            if (ports != null && ports.length > 1) {
                closeQuietly(ports[1]);
            }
        }
    }

    void shutdown() {
        for (Request request : requests.toArray(new Request[0])) {
            request.cancel();
        }
        workers.shutdownNow();
    }

    private final class Request extends WebMessagePort.WebMessageCallback {
        final WebMessagePort port;
        final Runnable expire = this::cancel;
        Future<?> task;
        volatile boolean cancelled;
        volatile HttpsURLConnection connection;

        Request(WebMessagePort port) {
            this.port = port;
        }

        @Override
        public void onMessage(WebMessagePort port, WebMessage message) {
            String body = message.getData();
            if ("cancel".equals(body)) {
                cancel();
                return;
            }
            if (cancelled || task != null) {
                return;
            }
            ui.removeCallbacks(expire);
            if (body == null || body.length() > REQUEST_LIMIT) {
                finish(error("invalid"));
                return;
            }
            task = workers.submit(() -> {
                String response = fetchImage(body);
                ui.post(() -> finish(response));
            });
        }

        void cancel() {
            cancelled = true;
            if (task != null) {
                task.cancel(true);
            }
            HttpsURLConnection active = connection;
            if (active != null) {
                // Disconnect can wait for an in-progress socket read, so keep it off the UI thread.
                new Thread(active::disconnect, "agnes-image-cancel").start();
            }
            close();
        }

        void finish(String response) {
            send(response);
            close();
        }

        private void send(String response) {
            if (!cancelled) {
                try {
                    port.postMessage(new WebMessage(response));
                } catch (Throwable ignored) {
                    // The page can close while the request is in flight.
                }
            }
        }

        private void close() {
            ui.removeCallbacks(expire);
            if (requests.remove(this)) {
                closeQuietly(port);
            }
        }

        private String fetchImage(String requestBody) {
            String key;
            try {
                key = storage.loadImageKey("agnes");
            } catch (Exception ignored) {
                return error("storage");
            }
            if (key == null) {
                return error("missing_key");
            }
            byte[] bytes = requestBody.getBytes(StandardCharsets.UTF_8);
            if (bytes.length > REQUEST_LIMIT) {
                return error("invalid");
            }
            try {
                HttpsURLConnection request = (HttpsURLConnection) new URL(ENDPOINT).openConnection();
                connection = request;
                if (cancelled) {
                    return error("cancelled");
                }
                request.setInstanceFollowRedirects(false);
                request.setConnectTimeout(20_000);
                request.setReadTimeout(300_000);
                request.setRequestMethod("POST");
                request.setRequestProperty("Authorization", "Bearer " + key);
                request.setRequestProperty("Content-Type", "application/json");
                request.setDoOutput(true);
                request.setFixedLengthStreamingMode(bytes.length);
                ui.post(() -> send("{\"endpoint\":\"" + ENDPOINT + "\"}"));
                try (OutputStream stream = request.getOutputStream()) {
                    stream.write(bytes);
                }
                int status = request.getResponseCode();
                ui.post(() -> send("{\"httpStatus\":" + status + "}"));
                boolean success = status >= 200 && status < 300;
                try (InputStream stream = success ? request.getInputStream() : request.getErrorStream()) {
                    return new JSONObject().put("status", status)
                            .put("body", readBody(stream, success ? RESPONSE_LIMIT : 16 * 1024))
                            .toString();
                }
            } catch (SocketTimeoutException ignored) {
                return error("timeout");
            } catch (Exception ignored) {
                return error("network");
            } finally {
                HttpsURLConnection active = connection;
                connection = null;
                if (active != null) {
                    active.disconnect();
                }
            }
        }
    }

    private static String error(String code) {
        return "{\"error\":\"" + code + "\"}";
    }

    private static String readBody(InputStream stream, int limit) throws IOException {
        if (stream == null) {
            return "";
        }
        ByteArrayOutputStream result = new ByteArrayOutputStream();
        byte[] buffer = new byte[8192];
        int length;
        while ((length = stream.read(buffer)) != -1) {
            if (length > limit - result.size()) {
                throw new IOException("Image response is too large");
            }
            result.write(buffer, 0, length);
        }
        return new String(result.toByteArray(), StandardCharsets.UTF_8);
    }
}
