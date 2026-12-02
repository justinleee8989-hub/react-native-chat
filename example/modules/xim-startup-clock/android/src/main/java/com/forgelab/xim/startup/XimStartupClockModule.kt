package com.forgelab.xim.startup

import android.content.pm.ApplicationInfo
import android.os.Build
import android.os.Process
import android.os.SystemClock
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class XimStartupClockModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("XimStartupClock")

    Function("read") {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) return@Function null
      val context = appContext.reactContext ?: return@Function null
      // Both timestamps use elapsedRealtime, including time spent in sleep.
      // This is a native observation, not a frame presentation timestamp.
      val startedAt = Process.getStartElapsedRealtime()
      val sampledAt = SystemClock.elapsedRealtime()
      mapOf(
        "processID" to Process.myPid(),
        "processStartedAtMs" to startedAt.toDouble(),
        "sampledAtMs" to sampledAt.toDouble(),
        "debuggable" to ((context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0)
      )
    }
  }
}
