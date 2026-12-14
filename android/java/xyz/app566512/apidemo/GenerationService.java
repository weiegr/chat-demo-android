package xyz.app566512.apidemo;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.util.Log;

import java.util.HashSet;
import java.util.Set;

/** 为用户发起的流式传输保留前台进程优先级。请求仍由原 WebView 持有，不重放。 */
public final class GenerationService extends Service {
    private static final String CHANNEL = "generation";
    private static final int NOTIFICATION = 1;
    // 仅在主线程操作。不同 Activity 可能短暂重叠，不持有 Activity 本身。
    private static final Set<Object> owners = new HashSet<>();
    private static boolean starting;
    private final Handler handler = new Handler(Looper.getMainLooper());

    static void setActive(Context context, Object owner, boolean active) {
        Intent intent = new Intent(context, GenerationService.class);
        try {
            if (active) {
                if (owners.add(owner) && owners.size() == 1 && !starting) {
                    context.startForegroundService(intent);
                    starting = true;
                }
            } else if (owners.remove(owner) && owners.isEmpty() && !starting) {
                context.stopService(intent);
            }
        } catch (RuntimeException error) {
            // 系统可能已将应用切至后台并拒绝启动；保留原请求。
            owners.remove(owner);
            Log.w("AbyssGeneration", "Could not update foreground service", error);
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        starting = false;
        try {
            NotificationManager manager = getSystemService(NotificationManager.class);
            NotificationChannel channel = new NotificationChannel(
                    CHANNEL, getString(R.string.generation_channel), NotificationManager.IMPORTANCE_LOW);
            channel.setShowBadge(false);
            manager.createNotificationChannel(channel);
            Intent open = new Intent(this, MainActivity.class)
                    .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            Notification notification = new Notification.Builder(this, CHANNEL)
                    .setSmallIcon(R.drawable.ic_launcher_monochrome)
                    .setContentTitle(getString(R.string.generation_progress))
                    .setContentIntent(PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE))
                    .setOngoing(true)
                    .setOnlyAlertOnce(true)
                    .setCategory(Notification.CATEGORY_PROGRESS)
                    .build();
            startForeground(NOTIFICATION, notification);
            // 即发即停也先完成系统要求的前台提升，再结束服务。
            if (owners.isEmpty()) {
                stopSelf(startId);
                return START_NOT_STICKY;
            }
            // 页面脚本异常时也不无限期驻留。
            handler.removeCallbacksAndMessages(null);
            handler.postDelayed(this::expire, 60 * 60_000L);
        } catch (RuntimeException error) {
            Log.w("AbyssGeneration", "Foreground service unavailable", error);
            expire();
        }
        return START_NOT_STICKY;
    }

    private void expire() {
        owners.clear();
        stopSelf();
    }

    @Override
    public void onTimeout(int startId, int fgsType) {
        expire();
    }

    @Override
    public void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        stopForeground(STOP_FOREGROUND_REMOVE);
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
