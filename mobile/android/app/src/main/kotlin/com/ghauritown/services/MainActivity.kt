package com.ghauritown.services

import android.app.NotificationChannel
import android.app.NotificationManager
import android.os.Build
import android.os.Bundle
import io.flutter.embedding.android.FlutterActivity

class MainActivity : FlutterActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Channel used by push notifications (the push edge function sends channel_id "gts_updates").
        // Creating an existing channel again is a no-op, so this is safe on every start.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                "gts_updates",
                "Booking and payment updates",
                NotificationManager.IMPORTANCE_HIGH,
            )
            channel.description = "Tanker booking, delivery and khata updates"
            getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
        }
    }
}
