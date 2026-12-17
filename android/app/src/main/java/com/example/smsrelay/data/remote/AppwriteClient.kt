package com.example.smsrelay.data.remote

import com.example.smsrelay.data.AppwriteConfig
import com.example.smsrelay.data.local.SmsEntity
import com.example.smsrelay.data.session.AppwriteSession
import com.example.smsrelay.data.session.SessionStore
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpCookie
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.time.Instant

class SignedOutException : Exception("会话已过期，请重新登录")

class AppwriteClient(baseUrl: String, private val projectId: String, private val sessionStore: SessionStore) {
    private val endpoint = baseUrl.trimEnd('/')
    val isConfigured get() = AppwriteConfig(endpoint, projectId).isValid
    private val tables = "/tablesdb/6b22d5440024db848bcb/tables"

    suspend fun login(email: String, password: String) = withContext(Dispatchers.IO) {
        val result = request("POST", "/account/sessions/email", JSONObject().put("email", email).put("password", password))
        val data = result.json()
        val cookie = result.cookies.firstOrNull { it.name == "a_session_$projectId" && it.value.isNotEmpty() }
            ?: error("Appwrite 未返回会话，请检查项目配置")
        sessionStore.save(AppwriteSession("${cookie.name}=${cookie.value}", data.getString("userId"),
            Instant.parse(data.getString("expire")).epochSecond))
    }

    suspend fun logout(session: AppwriteSession) = withContext(Dispatchers.IO) {
        request("DELETE", "/account/sessions/current", session = session)
        Unit
    }

    private fun current(): AppwriteSession {
        val session = sessionStore.get() ?: throw SignedOutException()
        if (session.expiresAtEpochSeconds <= Instant.now().epochSecond) throw SignedOutException()
        return session
    }

    // 每行只授权当前账号。不同账号使用不同的设备行 ID。
    private fun rowId(vararg parts: String) = MessageDigest.getInstance("SHA-256")
        .digest(parts.joinToString("\u0000").toByteArray()).take(18).joinToString("") { "%02x".format(it) }

    private fun row(session: AppwriteSession, data: JSONObject, editable: Boolean = false): JSONObject {
        val role = "user:${session.userId}"
        val permissions = JSONArray().put("read(\"$role\")")
        if (editable) permissions.put("update(\"$role\")")
        return JSONObject().put("permissions", permissions).put("data", data.put("owner_id", session.userId))
    }

    suspend fun ensureDevice(deviceId: String, name: String) = withContext(Dispatchers.IO) {
        val session = current()
        val id = rowId(session.userId, deviceId)
        request("PUT", "$tables/relay_devices/rows/$id",
            row(session, JSONObject().put("name", name), true), session).json()
        Unit
    }

    suspend fun upload(deviceId: String, message: SmsEntity) = withContext(Dispatchers.IO) {
        val session = current()
        val device = rowId(session.userId, deviceId)
        val id = rowId(device, message.clientMessageId)
        val data = JSONObject().put("device_id", device).put("client_message_id", message.clientMessageId)
            .put("sender", message.sender).put("recipient", message.recipient).put("body", message.body)
            .put("received_at", Instant.ofEpochMilli(message.receivedAt).toString())
            .put("subscription_id", message.subscriptionId).put("sim_slot", message.simSlot)
        val path = "$tables/relay_sms/rows"
        val result = request("POST", path, row(session, data).put("rowId", id), session)
        // 超时后重试可能遇到重复 ID。确认原记录归属和指纹再标记成功。
        if (result.code == 409) {
            val old = request("GET", "$path/$id", session = session).json()
            check(old.getString("owner_id") == session.userId && old.getString("device_id") == device &&
                old.getString("client_message_id") == message.clientMessageId) { "短信记录冲突" }
        } else result.json()
        Unit
    }

    private class Result(val code: Int, val body: String, val cookies: List<HttpCookie>) {
        fun json(): JSONObject {
            check(code in 200..299) { if (code == 401) "请检查邮箱和密码" else "Appwrite 请求失败（HTTP $code）" }
            return JSONObject(body)
        }
    }

    private fun request(method: String, path: String, data: JSONObject? = null, session: AppwriteSession? = null): Result {
        check(isConfigured)
        val connection = URL(endpoint + path).openConnection() as HttpURLConnection
        try {
            connection.instanceFollowRedirects = false
            connection.requestMethod = method
            connection.connectTimeout = 10000
            connection.readTimeout = 15000
            connection.setRequestProperty("X-Appwrite-Project", projectId)
            connection.setRequestProperty("Content-Type", "application/json")
            session?.let { connection.setRequestProperty("Cookie", it.cookie) }
            if (data != null) {
                connection.doOutput = true
                connection.outputStream.use { it.write(data.toString().toByteArray()) }
            }
            val code = connection.responseCode
            if (code == 401 && session != null) {
                if (sessionStore.get() == session) sessionStore.clear()
                throw SignedOutException()
            }
            val cookies = connection.headerFields.entries.filter { it.key.equals("Set-Cookie", true) }
                .flatMap { it.value }.flatMap { HttpCookie.parse(it) }
            val body = if (code in 200..299) connection.inputStream.bufferedReader().use { it.readText() } else ""
            return Result(code, body, cookies)
        } finally { connection.disconnect() }
    }
}
