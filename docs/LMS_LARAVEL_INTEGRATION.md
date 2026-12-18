# Panduan Integrasi NgajarIn ke LMS Laravel (Millatuna)

NgajarIn mendukung **2 mode integrasi sekaligus** untuk LMS berbasis **Laravel (PHP)**:
1. **Tab Baru / Redirect URL** (`https://ngajarin.jagattech.my.id/?lms_token=<JWT>`)
2. **Embed `<iframe>`** di dalam halaman materi LMS (mendukung `?lms_token=...` maupun `postMessage`, tanpa bergantung pada third-party cookies)

---

## 1. Konfigurasi `.env`

### Di `server/.env` (NgajarIn)
```env
# Samakan persis dengan NGAJARIN_JWT_SECRET di Laravel .env (minimal 32 karakter acak)
LMS_JWT_SECRET=ganti-dengan-random-secret-minimal-32-karakter
# Samakan dengan NGAJARIN_LMS_API_KEY di Laravel .env (untuk dashboard progres guru)
LMS_API_KEY=ganti-dengan-api-key-rahasia-lms
# Domain LMS Laravel yang diizinkan (pisahkan koma jika lebih dari satu)
LMS_ALLOWED_ORIGINS=https://millatuna.jagattech.my.id,http://localhost:8000
# Wajib false di produksi agar login siswa hanya lewat SSO LMS
ALLOW_DEV_LMS_LOGIN=false
```

### Di `.env` (Laravel LMS)
```env
NGAJARIN_BASE_URL=https://ngajarin.jagattech.my.id
NGAJARIN_API_URL=https://ngajarin.jagattech.my.id
NGAJARIN_JWT_SECRET=ganti-dengan-random-secret-minimal-32-karakter
NGAJARIN_LMS_API_KEY=ganti-dengan-api-key-rahasia-lms
```

---

## 2. Install Library JWT di Laravel

```bash
composer require firebase/php-jwt
```

---

## 3. Service Pembuat Token SSO di Laravel

Simpan di `app/Services/NgajarInSsoService.php`:

```php
<?php

namespace App\Services;

use App\Models\User;
use Firebase\JWT\JWT;
use Illuminate\Support\Facades\Http;

class NgajarInSsoService
{
    /**
     * Membuat token SSO HS256 jangka pendek (120 detik) untuk akun siswa yang sedang login di Laravel.
     */
    public function createStudentSsoToken(
        User $user,
        ?string $courseId = null,
        ?string $topicTitle = null
    ): string {
        $now = time();

        $payload = [
            'sub'         => (string) $user->id,        // ID unik siswa di LMS (wajib)
            'name'        => $user->name,               // Nama siswa yang disapa Kak Arin (wajib)
            'class_name'  => $user->class_name ?? null, // Mis. "XI IPA 1" (opsional)
            'role'        => $user->role ?? 'student',  // student | teacher | admin
            'school_id'   => (string) ($user->school_id ?? 'default'),
            'course_id'   => $courseId,
            'topic_title' => $topicTitle,
            'iat'         => $now,
            'exp'         => $now + 120,                // Berlaku 2 menit untuk handshake
        ];

        return JWT::encode($payload, config('services.ngajarin.jwt_secret'), 'HS256');
    }

    /**
     * URL siap buka untuk tombol Redirect / Tab Baru atau src <iframe>.
     */
    public function buildLaunchUrl(
        User $user,
        ?string $courseId = null,
        ?string $topicTitle = null
    ): string {
        $token = $this->createStudentSsoToken($user, $courseId, $topicTitle);
        $base  = rtrim(config('services.ngajarin.base_url'), '/');

        return $base . '/?lms_token=' . urlencode($token);
    }

    /**
     * Mengambil ringkasan progres & riwayat belajar siswa untuk dashboard guru di LMS.
     */
    public function getStudentProgressSummary(string|int $studentId): array
    {
        $api = rtrim(config('services.ngajarin.api_url'), '/');

        $response = Http::withHeaders([
            'X-LMS-API-Key' => config('services.ngajarin.api_key'),
        ])->get("{$api}/api/lms/students/{$studentId}/summary");

        $response->throw();

        return $response->json();
    }
}
```

Tambahkan konfigurasi di `config/services.php`:

```php
'ngajarin' => [
    'base_url'   => env('NGAJARIN_BASE_URL', 'https://ngajarin.jagattech.my.id'),
    'api_url'    => env('NGAJARIN_API_URL', 'https://ngajarin.jagattech.my.id'),
    'jwt_secret' => env('NGAJARIN_JWT_SECRET'),
    'api_key'    => env('NGAJARIN_LMS_API_KEY'),
],
```

---

## 4. Contoh Penggunaan di Controller & Blade Laravel

### Controller (`TutorController.php`)
```php
public function openTutor(Request $request, NgajarInSsoService $sso)
{
    $user = $request->user();
    $launchUrl = $sso->buildLaunchUrl(
        $user,
        courseId: $request->query('course_id', 'PAI-SMA'),
        topicTitle: $request->query('topic')
    );

    // Opsi A: Redirect / Tab Baru
    if ($request->boolean('redirect')) {
        return redirect()->away($launchUrl);
    }

    // Opsi B: Embed iframe di dalam halaman materi LMS
    return view('lms.tutor-embed', [
        'launchUrl' => $launchUrl,
        'ssoToken'  => $sso->createStudentSsoToken($user),
    ]);
}
```

### Blade Template untuk Embed `<iframe>` (`resources/views/lms/tutor-embed.blade.php`)
> **Penting:** Wajib sertakan atribut `allow="microphone; autoplay"` pada `<iframe>` agar fitur suara Live Kak Arin bekerja di browser!

```html
<div style="width: 100%; height: calc(100vh - 64px); border-radius: 16px; overflow: hidden;">
  <iframe
    id="ngajarin-frame"
    src="{{ $launchUrl }}"
    title="NgajarIn — AI Tutor Board"
    style="width: 100%; height: 100%; border: 0;"
    allow="microphone; autoplay"
    allowfullscreen
  ></iframe>
</div>

{{-- Opsional: refresh token SSO tanpa me-reload iframe lewat postMessage --}}
<script>
  function refreshNgajarInAuth(freshJwtToken) {
    const frame = document.getElementById('ngajarin-frame');
    if (frame && frame.contentWindow) {
      frame.contentWindow.postMessage(
        { type: 'NGAJARIN_LMS_AUTH', token: freshJwtToken },
        '{{ rtrim(config("services.ngajarin.base_url"), "/") }}'
      );
    }
  }
</script>
```


---

## 5. Integrasi Modul Pembelajaran, Generate 1× oleh Guru & Monitoring Real-Time

Integrasi penuh antara **Millatuna PAI LMS (`E:\PROJECT\lms`)** dan **NgajarIn (`e:\PROJECT\chatbot`)** mendukung:

1. **Internal Module Brief API (LMS → NgajarIn):**
   - `GET /api/v1/internal/modules/{slug}/ai-brief?student_key=...&lesson_id=...` (header `X-LMS-API-Key`)
   - Mengirim tujuan pembelajaran, `ai_scope_guidelines`, `ai_misconceptions`, daftar sub-bab, materi sub-bab aktif, dalil, studi kasus, `socratic_prompts`, `checkpoints`, catatan siswa, serta `compiled_package` jika guru sudah mengunci paket 1×.
2. **Generate 1× oleh Guru (Compiled Module Package):**
   - Guru membuka **Tab 4: Pratinjau AI** pada Editor Modul di LMS → klik **Generate 1×** → NgajarIn mengompilasi langkah papan tulis + audio narasi Kak Arin (`/api/compiled-audio/:file`) + ayat/Tajwid/rumus deterministik via `POST /api/lms/compile-lesson`.
   - Guru dapat mengedit naskah langkah (audio langkah berubah otomatis dirender ulang via `POST /api/lms/resynthesize-step-audio`), lalu klik **Kunci & Terbitkan** agar seluruh siswa menerima materi yang 100% identik.
   - Saat siswa memutar paket, siswa tetap bisa menyela kapan saja (teks, suara STT, atau klik papan) lewat `POST /api/lms/module-detour` dan otomatis lanjut (*Auto-Resume*) setelah interaksi.
3. **Webhook Progres & Monitoring Guru (NgajarIn → LMS):**
   - `POST /api/v1/internal/ngajarin/events` (header `X-LMS-API-Key` + HMAC `X-NgajarIn-Signature: sha256=...`)
   - Otomatis menandai sub-bab selesai di `student_module_progress` saat `lesson.mastered` diterima dan mengisi dashboard `/monitoring` guru secara real-time.
