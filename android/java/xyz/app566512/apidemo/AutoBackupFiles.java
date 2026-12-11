package xyz.app566512.apidemo;

import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.Context;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.regex.Pattern;
import java.util.zip.CRC32;

/** 自动快照独立的发布和保留规则。 */
final class AutoBackupFiles {
    static final String SUBDIRECTORY = "Abyss/Backups";
    static final String RELATIVE_PATH = Environment.DIRECTORY_DOWNLOADS + "/" + SUBDIRECTORY + "/";
    private static final int RETENTION = 3;
    private static final Pattern NAME = Pattern.compile(
            "abyss-snapshot-auto-\\d{4}-\\d{2}-\\d{2}-\\d{6}(?:(?: \\(\\d+\\))|_\\d+)?\\.zip");

    private AutoBackupFiles() {}

    static boolean isBackupName(String name) {
        return name != null && name.length() < 80 && NAME.matcher(name).matches();
    }

    /** 校验落盘数据与写入流一致，并检查无注释 ZIP32 的结束记录。 */
    static void verify(InputStream input, long expectedSize, long expectedCrc) throws IOException {
        if (input == null) {
            throw new IOException("无法重新读取自动备份");
        }
        CRC32 crc = new CRC32();
        byte[] buffer = new byte[128 * 1024];
        byte[] tail = new byte[22];
        long size = 0;
        int count;
        while ((count = input.read(buffer)) != -1) {
            crc.update(buffer, 0, count);
            size += count;
            if (count >= tail.length) {
                System.arraycopy(buffer, count - tail.length, tail, 0, tail.length);
            } else {
                System.arraycopy(tail, count, tail, 0, tail.length - count);
                System.arraycopy(buffer, 0, tail, tail.length - count, count);
            }
        }
        long directorySize = uint32(tail, 12);
        long directoryOffset = uint32(tail, 16);
        if (size != expectedSize || crc.getValue() != expectedCrc || size < tail.length
                || uint32(tail, 0) != 0x06054b50L || tail[20] != 0 || tail[21] != 0
                || directorySize == 0 || directoryOffset == 0
                || directoryOffset + directorySize != size - tail.length) {
            throw new IOException("自动备份完整性校验失败");
        }
    }

    private static long uint32(byte[] bytes, int offset) {
        return (bytes[offset] & 255L) | ((bytes[offset + 1] & 255L) << 8)
                | ((bytes[offset + 2] & 255L) << 16) | ((bytes[offset + 3] & 255L) << 24);
    }

    /**
     * 列出本机已有的自动备份，新的在前，供前端在本地会话库为空时提示可恢复。
     * 只返回文件名与字节数，不暴露路径。
     */
    static String listBackupsJson(Context context) {
        try {
            JSONArray result = new JSONArray();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ContentResolver resolver = context.getContentResolver();
                String[] columns = {
                        MediaStore.Downloads.DISPLAY_NAME,
                        MediaStore.Downloads.SIZE
                };
                String selection = MediaStore.Downloads.RELATIVE_PATH + "=? AND "
                        + MediaStore.Downloads.OWNER_PACKAGE_NAME + "=? AND "
                        + MediaStore.Downloads.IS_PENDING + "=0";
                try (Cursor cursor = resolver.query(MediaStore.Downloads.EXTERNAL_CONTENT_URI,
                        columns, selection,
                        new String[]{RELATIVE_PATH, context.getPackageName()},
                        MediaStore.Downloads.DATE_ADDED + " DESC")) {
                    while (cursor != null && cursor.moveToNext()) {
                        String name = cursor.getString(0);
                        long size = cursor.getLong(1);
                        if (isBackupName(name) && size > 0) {
                            result.put(new JSONObject().put("name", name).put("size", size));
                        }
                    }
                }
            } else {
                File directory = backupDirectory(context);
                File[] files = directory == null ? null : directory.listFiles(
                        file -> file.isFile() && file.length() > 0 && isBackupName(file.getName()));
                if (files != null) {
                    Arrays.sort(files, Comparator.comparingLong(File::lastModified).reversed());
                    for (File file : files) {
                        result.put(new JSONObject().put("name", file.getName()).put("size", file.length()));
                    }
                }
            }
            return result.toString();
        } catch (RuntimeException | JSONException error) {
            Log.w("AbyssAutoBackup", "Could not list automatic snapshots");
            return "[]";
        }
    }

    /** 旧系统（Android 9 及以下）没有 MediaStore.Downloads，备份落在应用自己的下载目录。 */
    static File backupDirectory(Context context) {
        File downloads = context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
        return downloads == null ? null : new File(downloads, SUBDIRECTORY);
    }

    static void pruneDownloads(Context context, Uri published) {
        ContentResolver resolver = context.getContentResolver();
        Uri collection = MediaStore.Downloads.EXTERNAL_CONTENT_URI;
        String[] columns = { MediaStore.Downloads._ID, MediaStore.Downloads.DISPLAY_NAME };
        String selection = MediaStore.Downloads.RELATIVE_PATH + "=? AND "
                + MediaStore.Downloads.OWNER_PACKAGE_NAME + "=? AND "
                + MediaStore.Downloads.IS_PENDING + "=0";
        long publishedId = ContentUris.parseId(published);
        try {
            ArrayList<Long> expired = new ArrayList<>();
            try (Cursor cursor = resolver.query(collection, columns, selection,
                    new String[]{RELATIVE_PATH, context.getPackageName()}, MediaStore.Downloads._ID + " DESC")) {
                int kept = 1;
                while (cursor != null && cursor.moveToNext()) {
                    long id = cursor.getLong(0);
                    if (id != publishedId && isBackupName(cursor.getString(1)) && kept++ >= RETENTION) {
                        expired.add(id);
                    }
                }
            }
            for (long id : expired) {
                if (resolver.delete(ContentUris.withAppendedId(collection, id), null, null) != 1) {
                    Log.w("AbyssAutoBackup", "Could not remove an old automatic snapshot");
                }
            }
        } catch (RuntimeException error) {
            Log.w("AbyssAutoBackup", "Could not rotate automatic snapshots");
        }
    }

    static void pruneDirectory(File published) {
        try {
            File[] old = published.getParentFile().listFiles(
                    file -> !file.equals(published) && file.isFile() && isBackupName(file.getName()));
            if (old == null) {
                return;
            }
            Arrays.sort(old, Comparator.comparingLong(File::lastModified).reversed()
                    .thenComparing(File::getName, Comparator.reverseOrder()));
            for (int index = RETENTION - 1; index < old.length; index++) {
                if (!old[index].delete()) {
                    Log.w("AbyssAutoBackup", "Could not remove an old automatic snapshot");
                }
            }
        } catch (RuntimeException error) {
            Log.w("AbyssAutoBackup", "Could not rotate automatic snapshots");
        }
    }
}
