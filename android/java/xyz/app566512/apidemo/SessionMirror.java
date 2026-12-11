package xyz.app566512.apidemo;

import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteDoneException;
import android.database.sqlite.SQLiteOpenHelper;
import android.database.sqlite.SQLiteStatement;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** 在 WebView 存储目录之外保留会话正文和偏好。附件原件由 AttachmentMirror 单独保存。 */
final class SessionMirror extends SQLiteOpenHelper {
    private static SessionMirror instance;

    static synchronized SessionMirror get(Context context) {
        if (instance == null) {
            instance = new SessionMirror(context.getApplicationContext());
        }
        return instance;
    }

    private SessionMirror(Context context) {
        super(context, "abyss-mirror.db", null, 1);
    }

    @Override
    public void onCreate(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE sessions (id TEXT PRIMARY KEY, json TEXT NOT NULL, updated_at INTEGER NOT NULL)");
        db.execSQL("CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
    }

    @Override
    public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
        throw new IllegalStateException("Missing mirror migration");
    }

    /** 直接存下前端的 JSON，避免大消息在同步桥上重新解析、序列化。 */
    synchronized void upsert(String id, long updatedAt, String json) {
        if (id == null || id.isEmpty() || json == null || json.isEmpty()) {
            throw new IllegalArgumentException();
        }
        getWritableDatabase().execSQL(
                "INSERT OR REPLACE INTO sessions (id, updated_at, json) VALUES (?, ?, ?)",
                new Object[]{id, updatedAt, json});
    }

    synchronized void delete(String payload) throws JSONException {
        JSONArray ids = new JSONArray(payload);
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try (SQLiteStatement statement = db.compileStatement("DELETE FROM sessions WHERE id = ?")) {
            for (int index = 0; index < ids.length(); index++) {
                statement.bindString(1, ids.getString(index));
                statement.executeUpdateDelete();
            }
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
    }

    synchronized String listIds() throws JSONException {
        JSONArray result = new JSONArray();
        try (Cursor cursor = getReadableDatabase().rawQuery("SELECT id, updated_at FROM sessions", null)) {
            while (cursor.moveToNext()) {
                JSONObject entry = new JSONObject();
                entry.put("id", cursor.getString(0));
                entry.put("updatedAt", cursor.getLong(1));
                result.put(entry);
            }
        }
        return result.toString();
    }

    /** 单值查询不经过 CursorWindow，避免大会话或含封面图的偏好超过窗口上限。 */
    private String readString(String sql, String key) {
        try (SQLiteStatement statement = getReadableDatabase().compileStatement(sql)) {
            statement.bindString(1, key);
            return statement.simpleQueryForString();
        } catch (SQLiteDoneException absent) {
            return null;
        }
    }

    synchronized String getSession(String id) {
        return readString("SELECT json FROM sessions WHERE id = ?", id);
    }

    synchronized String getMeta(String key) {
        return readString("SELECT value FROM meta WHERE key = ?", key);
    }

    synchronized void putMeta(String key, String value) {
        getWritableDatabase().execSQL("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)",
                new Object[]{key, value});
    }

    synchronized void clearSessions() {
        getWritableDatabase().delete("sessions", null, null);
    }
}
