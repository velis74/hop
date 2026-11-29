package net.hopwatch.app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.ActivityNotFoundException
import android.content.Intent
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.os.Build
import android.provider.AlarmClock
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

/** The clock app's alarm and the loud alarm notification channel; Android only. */
@CapacitorPlugin(name = "HopwatchAlarm")
class HopwatchAlarmPlugin : Plugin() {

    /** Opens the clock app with an alarm at `hour`:`minutes` to confirm; resolves `{ result: set | noClockApp }`. */
    @PluginMethod
    fun setClockAlarm(call: PluginCall) {
        val hour = call.getInt("hour")
        val minutes = call.getInt("minutes")
        if (hour == null || minutes == null || hour !in 0..23 || minutes !in 0..59) {
            call.reject("hour (0-23) and minutes (0-59) are required")
            return
        }
        val intent = Intent(AlarmClock.ACTION_SET_ALARM)
            .putExtra(AlarmClock.EXTRA_HOUR, hour)
            .putExtra(AlarmClock.EXTRA_MINUTES, minutes)
            .putExtra(AlarmClock.EXTRA_MESSAGE, call.getString("message") ?: "")
            .putExtra(AlarmClock.EXTRA_SKIP_UI, false)
        try {
            if (intent.resolveActivity(context.packageManager) == null) {
                call.resolve(result("noClockApp"))
                return
            }
            activity.startActivity(intent)
            call.resolve(result("set"))
        } catch (error: ActivityNotFoundException) {
            call.resolve(result("noClockApp"))
        } catch (error: Exception) {
            call.reject(error.message ?: "The clock app could not be opened", error)
        }
    }

    /**
     * Creates the loud alarm channel `id`: high importance, the default alarm sound at alarm volume, vibration, private on
     * the lock screen. For an existing channel Android takes only the new name and description.
     */
    @PluginMethod
    fun ensureAlarmChannel(call: PluginCall) {
        val id = call.getString("id")
        val name = call.getString("name")
        if (id.isNullOrEmpty() || name.isNullOrEmpty()) {
            call.reject("id and name are required")
            return
        }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            call.resolve()
            return
        }
        val channel = NotificationChannel(id, name, NotificationManager.IMPORTANCE_HIGH).apply {
            description = call.getString("description") ?: ""
            setSound(
                RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM),
                AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ALARM)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build(),
            )
            enableVibration(true)
            lockscreenVisibility = Notification.VISIBILITY_PRIVATE
        }
        try {
            context.getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
            call.resolve()
        } catch (error: Exception) {
            call.reject(error.message ?: "The notification channel could not be created", error)
        }
    }

    private fun result(value: String) = JSObject().put("result", value)
}
