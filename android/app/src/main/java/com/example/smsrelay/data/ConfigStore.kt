package com.example.smsrelay.data

import android.content.Context
import com.example.smsrelay.BuildConfig

/** Appwrite URL 和 Project ID 都是客户端公开配置；真正的授权由 Auth + 行权限 完成。 */
data class AppwriteConfig(val url: String, val projectId: String) {
    val isValid: Boolean
        get() = runCatching {
            val endpoint = java.net.URI(url.trimEnd('/'))
            endpoint.scheme == "https" && endpoint.host != null && endpoint.userInfo == null &&
                endpoint.path == "/v1" && endpoint.query == null && endpoint.fragment == null &&
                projectId.matches(Regex("[a-zA-Z0-9][a-zA-Z0-9._-]{0,35}"))
        }.getOrDefault(false)
}

/** 在应用内配置优先、构建时配置兜底，方便同一个 APK 连接不同教学项目。 */
class ConfigStore(context: Context) {
    private val preferences = context.getSharedPreferences("appwrite_config", Context.MODE_PRIVATE)

    fun get(): AppwriteConfig = AppwriteConfig(
        url = preferences.getString(KEY_URL, null) ?: BuildConfig.APPWRITE_URL,
        projectId = preferences.getString(KEY_PROJECT_ID, null)
            ?: BuildConfig.APPWRITE_PROJECT_ID,
    )

    fun save(url: String, projectId: String) {
        preferences.edit()
            .putString(KEY_URL, url.trim().trimEnd('/'))
            .putString(KEY_PROJECT_ID, projectId.trim())
            .apply()
    }

    fun clear() {
        preferences.edit().clear().apply()
    }

    companion object {
        private const val KEY_URL = "url"
        private const val KEY_PROJECT_ID = "project_id"
    }
}
