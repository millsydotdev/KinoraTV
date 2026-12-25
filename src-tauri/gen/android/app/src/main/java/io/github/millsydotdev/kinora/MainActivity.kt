package io.github.millsydotdev.kinora

import android.app.UiModeManager
import io.github.millsydotdev.kinora.update.DirectAndroidUpdater
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.KeyEvent
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.core.view.WindowInsetsControllerCompat

class MainActivity : TauriActivity() {
  private val updater by lazy { DirectAndroidUpdater(this, BuildConfig.KINORA_DIRECT_UPDATES, "KinoraTV", 1000L) }
  private inner class UpdateBridge {
    @JavascriptInterface fun isStoreManaged(): Boolean = updater.isStoreManaged()
    @JavascriptInterface
    fun check(manual: Boolean) {
      val webView = activeWebView ?: return
      webView.post {
        val uri = Uri.parse(webView.url ?: return@post)
        if (uri.scheme != "http" || uri.host != "tauri.localhost" || uri.port != -1) return@post
        updater.check(manual)
      }
    }
  }

  override fun onResume() { super.onResume(); updater.onResume() }


  override fun onPause() { updater.onPause(); super.onPause() }


  override fun onDestroy() { updater.close(); super.onDestroy() }
  private var activeWebView: WebView? = null
  private var isTvDevice: Boolean = false

  private inner class SystemBarsBridge {
    @JavascriptInterface
    fun setLightIcons(light: Boolean) {
      val webView = activeWebView ?: return
      webView.post {
        val appUri = Uri.parse(webView.url ?: return@post)
        if (appUri.scheme != "http" || appUri.host != "tauri.localhost" || appUri.port != -1) return@post
        val controller = WindowInsetsControllerCompat(window, window.decorView)
        controller.isAppearanceLightStatusBars = light
        controller.isAppearanceLightNavigationBars = light
      }
    }
  }

  private val systemBarsBridge = SystemBarsBridge()

  private fun detectTvDevice(): Boolean {
    val uiModeManager = getSystemService(UI_MODE_SERVICE) as? UiModeManager
    val isTelevisionMode = uiModeManager?.currentModeType == Configuration.UI_MODE_TYPE_TELEVISION
    val hasLeanback = packageManager.hasSystemFeature(PackageManager.FEATURE_LEANBACK)
    val isFireTv = Build.MANUFACTURER.equals("Amazon", ignoreCase = true) &&
      packageManager.hasSystemFeature("amazon.hardware.fire_tv")
    return isTelevisionMode || hasLeanback || isFireTv
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    isTvDevice = detectTvDevice()
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    if (isTvDevice) {
      window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    }
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    activeWebView = webView
    webView.addJavascriptInterface(systemBarsBridge, "KinoraSystemBars")
    webView.addJavascriptInterface(UpdateBridge(), "KinoraAndroidUpdates")

    val syncSystemBarTheme = {
      webView.evaluateJavascript(
        """
        (function () {
          try {
            var update = function () {
              window.KinoraSystemBars.setLightIcons(document.documentElement.dataset.theme === 'light');
            };
            if (!window.__kinoraSystemBarsObserver) {
              window.__kinoraSystemBarsObserver = new MutationObserver(update);
              window.__kinoraSystemBarsObserver.observe(document.documentElement, {
                attributes: true,
                attributeFilter: ['data-theme']
              });
            }
            update();
          } catch (_) {}
        })();
        """.trimIndent(),
        null
      )
    }
    webView.post(syncSystemBarTheme)
    webView.postDelayed(syncSystemBarTheme, 1500)

    // Allow live TV channel zapping and next-episode autoplay without extra touch gestures.
    webView.settings.mediaPlaybackRequiresUserGesture = false
    if (isTvDevice) {
      val enableTvMode = {
        webView.evaluateJavascript(
          """
          (function () {
            try {
              document.documentElement.dataset.mode = 'tv';
              document.documentElement.dataset.platform = 'android-tv';
            } catch (_) {}
          })();
          """.trimIndent(),
          null
        )
      }
      webView.post(enableTvMode)
      webView.postDelayed(enableTvMode, 1500)
    }
  }

  private fun dispatchWebKey(key: String): Boolean {
    val webView = activeWebView ?: return false
    webView.evaluateJavascript(
      """
      (function () {
        try {
          var target = document.activeElement || window;
          var ev = new KeyboardEvent('keydown', { key: '$key', bubbles: true, cancelable: true });
          target.dispatchEvent(ev);
        } catch (_) {}
      })();
      """.trimIndent(),
      null
    )
    return true
  }

  override fun dispatchKeyEvent(event: KeyEvent): Boolean {
    if (event.action == KeyEvent.ACTION_DOWN) {
      // Forward Amazon Firestick, Android TV, and Bluetooth Xbox / PlayStation hardware
      // remote and controller keys cleanly into Kinora's universal remoteNav / inputManager.
      // Let DPAD arrows and DPAD_CENTER flow natively into WebView so both spatial nav and
      // the Android TV on-screen keyboard inside text inputs work seamlessly.
      val mappedKey = when (event.keyCode) {
        // Media transport (Firestick / Android TV / Shield / CEC remotes)
        KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE -> "MediaPlayPause"
        KeyEvent.KEYCODE_MEDIA_PLAY -> "Play"
        KeyEvent.KEYCODE_MEDIA_PAUSE -> "Pause"
        KeyEvent.KEYCODE_MEDIA_STOP -> "MediaStop"
        KeyEvent.KEYCODE_MEDIA_REWIND -> "MediaRewind"
        KeyEvent.KEYCODE_MEDIA_FAST_FORWARD -> "MediaFastForward"
        KeyEvent.KEYCODE_MEDIA_PREVIOUS -> "MediaTrackPrevious"
        KeyEvent.KEYCODE_MEDIA_NEXT -> "MediaTrackNext"

        // Channel, EPG, Menu, Info, Captions, Search, Volume Mute
        KeyEvent.KEYCODE_CHANNEL_UP -> "ChannelUp"
        KeyEvent.KEYCODE_CHANNEL_DOWN -> "ChannelDown"
        KeyEvent.KEYCODE_LAST_CHANNEL -> "MediaLast"
        KeyEvent.KEYCODE_MENU -> "ContextMenu"
        KeyEvent.KEYCODE_INFO -> "Info"
        KeyEvent.KEYCODE_GUIDE -> "Guide"
        KeyEvent.KEYCODE_TV -> "Guide"
        KeyEvent.KEYCODE_SEARCH -> "BrowserSearch"
        KeyEvent.KEYCODE_CAPTIONS -> "Subtitle"
        KeyEvent.KEYCODE_VOLUME_MUTE -> "AudioVolumeMute"
        KeyEvent.KEYCODE_MUTE -> "AudioVolumeMute"

        // Smart TV / HbbTV color buttons
        KeyEvent.KEYCODE_PROG_RED -> "ColorF0Red"
        KeyEvent.KEYCODE_PROG_GREEN -> "ColorF1Green"
        KeyEvent.KEYCODE_PROG_YELLOW -> "ColorF2Yellow"
        KeyEvent.KEYCODE_PROG_BLUE -> "ColorF3Blue"

        // Bluetooth Xbox / PlayStation / Switch / Fire TV Game Controller buttons
        KeyEvent.KEYCODE_BUTTON_A -> "GamepadSelect"
        KeyEvent.KEYCODE_BUTTON_B -> "BrowserBack"
        KeyEvent.KEYCODE_BUTTON_X -> "Guide"
        KeyEvent.KEYCODE_BUTTON_Y -> "MediaLast"
        KeyEvent.KEYCODE_BUTTON_L1 -> "ChannelDown"
        KeyEvent.KEYCODE_BUTTON_R1 -> "ChannelUp"
        KeyEvent.KEYCODE_BUTTON_L2 -> "MediaRewind"
        KeyEvent.KEYCODE_BUTTON_R2 -> "MediaFastForward"
        KeyEvent.KEYCODE_BUTTON_START -> "MediaPlayPause"
        KeyEvent.KEYCODE_BUTTON_SELECT -> "Info"
        KeyEvent.KEYCODE_BUTTON_MODE -> "BrowserHome"
        KeyEvent.KEYCODE_BUTTON_THUMBL -> "AudioVolumeMute"
        KeyEvent.KEYCODE_BUTTON_THUMBR -> "ContextMenu"
        else -> null
      }
      if (mappedKey != null && dispatchWebKey(mappedKey)) {
        return true
      }
    }
    return super.dispatchKeyEvent(event)
  }
}
