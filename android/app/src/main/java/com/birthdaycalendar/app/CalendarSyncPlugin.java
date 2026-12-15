package com.birthdaycalendar.app;

import android.Manifest;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.database.Cursor;
import android.net.Uri;
import android.provider.CalendarContract;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.Calendar;
import java.util.TimeZone;
import org.json.JSONObject;

/**
 * Writes birthdays into a local calendar ("생일 달력") in the system calendar provider,
 * which Samsung Calendar (and Google Calendar) display alongside other calendars.
 */
@CapacitorPlugin(
    name = "CalendarSync",
    permissions = {
        @Permission(alias = "calendar", strings = { Manifest.permission.READ_CALENDAR, Manifest.permission.WRITE_CALENDAR })
    }
)
public class CalendarSyncPlugin extends Plugin {

    private static final String ACCOUNT = "생일 달력";
    private static final int COLOR = 0xFFFF7AA2;

    private Uri asSyncAdapter(Uri uri) {
        return uri
            .buildUpon()
            .appendQueryParameter(CalendarContract.CALLER_IS_SYNCADAPTER, "true")
            .appendQueryParameter(CalendarContract.Calendars.ACCOUNT_NAME, ACCOUNT)
            .appendQueryParameter(CalendarContract.Calendars.ACCOUNT_TYPE, CalendarContract.ACCOUNT_TYPE_LOCAL)
            .build();
    }

    private boolean granted() {
        return getPermissionState("calendar") == PermissionState.GRANTED;
    }

    @PluginMethod
    public void sync(PluginCall call) {
        if (!granted()) {
            requestPermissionForAlias("calendar", call, "syncPermsCallback");
            return;
        }
        runSync(call);
    }

    @PermissionCallback
    private void syncPermsCallback(PluginCall call) {
        if (granted()) runSync(call);
        else call.reject("Calendar permission denied", "DENIED");
    }

    private void runSync(PluginCall call) {
        new Thread(() -> {
            try {
                ContentResolver cr = getContext().getContentResolver();
                long calId = ensureCalendar(cr);
                cr.delete(
                    asSyncAdapter(CalendarContract.Events.CONTENT_URI),
                    CalendarContract.Events.CALENDAR_ID + "=?",
                    new String[] { String.valueOf(calId) }
                );
                JSArray items = call.getArray("items", new JSArray());
                int count = 0;
                for (int i = 0; i < items.length(); i++) {
                    JSONObject b = items.getJSONObject(i);
                    insertEvent(cr, calId, b);
                    count++;
                }
                JSObject ret = new JSObject();
                ret.put("count", count);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Calendar sync failed: " + e.getMessage(), "FAILED", e);
            }
        }).start();
    }

    @PluginMethod
    public void disable(PluginCall call) {
        if (!granted()) {
            // Without permission nothing of ours can be there to remove.
            call.resolve();
            return;
        }
        new Thread(() -> {
            try {
                ContentResolver cr = getContext().getContentResolver();
                cr.delete(
                    asSyncAdapter(CalendarContract.Calendars.CONTENT_URI),
                    CalendarContract.Calendars.ACCOUNT_NAME + "=? AND " + CalendarContract.Calendars.ACCOUNT_TYPE + "=?",
                    new String[] { ACCOUNT, CalendarContract.ACCOUNT_TYPE_LOCAL }
                );
                call.resolve();
            } catch (Exception e) {
                call.reject("Calendar remove failed: " + e.getMessage(), "FAILED", e);
            }
        }).start();
    }

    private long ensureCalendar(ContentResolver cr) {
        try (
            Cursor c = cr.query(
                CalendarContract.Calendars.CONTENT_URI,
                new String[] { CalendarContract.Calendars._ID },
                CalendarContract.Calendars.ACCOUNT_NAME + "=? AND " + CalendarContract.Calendars.ACCOUNT_TYPE + "=?",
                new String[] { ACCOUNT, CalendarContract.ACCOUNT_TYPE_LOCAL },
                null
            )
        ) {
            if (c != null && c.moveToFirst()) return c.getLong(0);
        }
        ContentValues v = new ContentValues();
        v.put(CalendarContract.Calendars.ACCOUNT_NAME, ACCOUNT);
        v.put(CalendarContract.Calendars.ACCOUNT_TYPE, CalendarContract.ACCOUNT_TYPE_LOCAL);
        v.put(CalendarContract.Calendars.NAME, ACCOUNT);
        v.put(CalendarContract.Calendars.CALENDAR_DISPLAY_NAME, ACCOUNT);
        v.put(CalendarContract.Calendars.CALENDAR_COLOR, COLOR);
        v.put(CalendarContract.Calendars.CALENDAR_ACCESS_LEVEL, CalendarContract.Calendars.CAL_ACCESS_OWNER);
        v.put(CalendarContract.Calendars.OWNER_ACCOUNT, ACCOUNT);
        v.put(CalendarContract.Calendars.VISIBLE, 1);
        v.put(CalendarContract.Calendars.SYNC_EVENTS, 1);
        v.put(CalendarContract.Calendars.CALENDAR_TIME_ZONE, "UTC");
        Uri uri = cr.insert(asSyncAdapter(CalendarContract.Calendars.CONTENT_URI), v);
        if (uri == null) throw new IllegalStateException("Could not create calendar");
        return Long.parseLong(uri.getLastPathSegment());
    }

    private void insertEvent(ContentResolver cr, long calId, JSONObject b) throws Exception {
        int month = b.getInt("month"); // 0-11
        int day = b.getInt("day");
        int year = b.optInt("year", 0);
        if (year < 1900) year = 2000;
        boolean leapDay = month == 1 && day == 29;

        Calendar cal = Calendar.getInstance(TimeZone.getTimeZone("UTC"));
        cal.clear();
        cal.set(leapDay ? 2000 : year, month, day, 0, 0, 0);

        String title = "🎂 " + b.getString("name") + " 생일";
        ContentValues v = new ContentValues();
        v.put(CalendarContract.Events.CALENDAR_ID, calId);
        v.put(CalendarContract.Events.TITLE, title);
        String memo = b.optString("memo", "");
        if (!memo.isEmpty()) v.put(CalendarContract.Events.DESCRIPTION, memo);
        v.put(CalendarContract.Events.DTSTART, cal.getTimeInMillis());
        v.put(CalendarContract.Events.DURATION, "P1D");
        v.put(CalendarContract.Events.ALL_DAY, 1);
        v.put(CalendarContract.Events.EVENT_TIMEZONE, "UTC");
        // Feb 29 birthdays fall on the last day of February in common years.
        v.put(CalendarContract.Events.RRULE, leapDay ? "FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=-1" : "FREQ=YEARLY");
        v.put(CalendarContract.Events.HAS_ALARM, 0);
        cr.insert(asSyncAdapter(CalendarContract.Events.CONTENT_URI), v);
    }
}
