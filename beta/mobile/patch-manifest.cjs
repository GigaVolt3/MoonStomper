const fs = require('fs');
const path = require('path');

const manifest = path.join(__dirname, 'android', 'app', 'src', 'main', 'AndroidManifest.xml');
const NEED = [
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.VIBRATE',
  'android.permission.RECORD_AUDIO',
  'android.permission.MODIFY_AUDIO_SETTINGS',
  'android.permission.BLUETOOTH',
  'android.permission.WAKE_LOCK',
  'android.permission.SYSTEM_ALERT_WINDOW',
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_MICROPHONE',


  'android.permission.REQUEST_INSTALL_PACKAGES',
];

const DROP = [
  'android.permission.CAMERA',
  'android.permission.FOREGROUND_SERVICE_CAMERA',
  'android.permission.FOREGROUND_SERVICE_MEDIA_PROJECTION',
];

let t = fs.readFileSync(manifest, 'utf8');
let changed = false;
for (const p of DROP) {
  const re = new RegExp(`\\s*<uses-permission android:name="${p}"\\s*/>\\n?`, 'g');
  if (re.test(t)) { t = t.replace(re, ''); changed = true; }
}
for (const p of NEED) {
  if (!t.includes(`"${p}"`)) {
    t = t.replace('</manifest>', `  <uses-permission android:name="${p}" />\n</manifest>`);
    changed = true;
  }
}


if (!t.includes('android.permission.WRITE_EXTERNAL_STORAGE')) {
  t = t.replace('</manifest>',
    '  <uses-permission android:name="android.permission.WRITE_EXTERNAL_STORAGE" android:maxSdkVersion="28" />\n</manifest>');
  changed = true;
}


if (!t.includes('VoiceForegroundService')) {
  const SERVICE_SNIPPET = `        <service
            android:name="com.moonstomper.chat.VoiceForegroundService"
            android:foregroundServiceType="microphone"
            android:stopWithTask="false"
            android:exported="false" />
    </application>`;
  t = t.replace('</application>', SERVICE_SNIPPET);
  changed = true;
} else if (!t.includes('android:stopWithTask')) {


  t = t.replace(
    'android:name="com.moonstomper.chat.VoiceForegroundService"',
    'android:name="com.moonstomper.chat.VoiceForegroundService"\n            android:stopWithTask="false"'
  );
  changed = true;
}


if (!t.includes('MoonStomperFirebaseMessagingService')) {
  const FCM_SNIPPET = `        <service
            android:name="com.moonstomper.chat.MoonStomperFirebaseMessagingService"
            android:exported="false">
            <intent-filter>
                <action android:name="com.google.firebase.MESSAGING_EVENT" />
            </intent-filter>
        </service>
        <meta-data
            android:name="com.google.firebase.messaging.default_notification_channel_id"
            android:value="messages" />
        <meta-data
            android:name="com.google.firebase.messaging.default_notification_icon"
            android:resource="@drawable/ic_stat_moon" />
    </application>`;
  t = t.replace('</application>', FCM_SNIPPET);
  changed = true;
}
if (changed) fs.writeFileSync(manifest, t);
console.log(changed ? 'Manifest patched.' : 'Manifest already patched.');



if (!t.includes('NotificationReplyReceiver')) {
  const REPLY_SNIPPET = `        <receiver
            android:name="com.moonstomper.chat.NotificationReplyReceiver"
            android:exported="false">
            <intent-filter>
                <action android:name="com.moonstomper.chat.NOTIF_REPLY" />
            </intent-filter>
        </receiver>
    </application>`;
  t = t.replace('</application>', REPLY_SNIPPET);
  fs.writeFileSync(manifest, t);
  changed = true;
  console.log('Reply receiver registered.');
} else {
  console.log('Reply receiver already registered.');
}



if (!t.includes('.fileprovider')) {
  const FP_SNIPPET = `        <provider
            android:name="androidx.core.content.FileProvider"
            android:authorities="\${applicationId}.fileprovider"
            android:exported="false"
            android:grantUriPermissions="true">
            <meta-data
                android:name="android.support.FILE_PROVIDER_PATHS"
                android:resource="@xml/file_paths" />
        </provider>
    </application>`;
  t = t.replace('</application>', FP_SNIPPET);
  fs.writeFileSync(manifest, t);
  console.log('FileProvider registered.');
} else {
  console.log('FileProvider already registered.');
}



const xmlDir = path.join(__dirname, 'android', 'app', 'src', 'main', 'res', 'xml');
fs.mkdirSync(xmlDir, { recursive: true });
fs.writeFileSync(path.join(xmlDir, 'file_paths.xml'),
`<paths xmlns:android="http://schemas.android.com/apk/res/android">
    <external-files-path name="apk_downloads" path="Download/" />
</paths>
`);
console.log('file_paths.xml written.');



const SCHEME_FILTER = `        <intent-filter>
            <action android:name="android.intent.action.VIEW" />
            <category android:name="android.intent.category.DEFAULT" />
            <category android:name="android.intent.category.BROWSABLE" />
            <data android:scheme="moonstomper" android:host="auth" />
        </intent-filter>`;
let m2 = fs.readFileSync(manifest, 'utf8');
if (!m2.includes('android:scheme="moonstomper"')) {
  if (!m2.includes('</intent-filter>')) throw new Error('No intent-filter anchor in manifest');
  m2 = m2.replace('</intent-filter>', '</intent-filter>\n' + SCHEME_FILTER);
  fs.writeFileSync(manifest, m2);
  console.log('Deep-link intent-filter added.');
} else {
  console.log('Deep-link intent-filter already present.');
}




const gradlePath = path.join(__dirname, 'android', 'app', 'build.gradle');
const versions = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'version.json'), 'utf8'));
const codePath = path.join(__dirname, '.versioncode');
const raw = fs.existsSync(codePath) ? fs.readFileSync(codePath, 'utf8').trim() : '';
const parts = raw.includes(':') ? raw.split(':') : [null, raw];
let code = parseInt(parts[1], 10) || 1;
if (parts[0] !== versions.mobile) code += 1;
fs.writeFileSync(codePath, versions.mobile + ':' + code);
let g = fs.readFileSync(gradlePath, 'utf8');
g = g.replace(/versionCode \d+/, `versionCode ${code}`);
g = g.replace(/versionName "[^"]*"/, `versionName "${versions.mobile}"`);
fs.writeFileSync(gradlePath, g);
console.log(`Versions pinned: versionName=${versions.mobile} versionCode=${code}`);


try {
  const pkgPath = path.join(__dirname, 'package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  pkg.version = versions.mobile;
  fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n');

  const capPath = path.join(__dirname, 'capacitor.config.json');
  const cap = JSON.parse(fs.readFileSync(capPath, 'utf8'));
  if (cap.android) cap.android.appendUserAgent = `MoonStomperApp/${versions.mobile}`;
  fs.writeFileSync(capPath, JSON.stringify(cap, null, 2) + '\n');
} catch (e) {
  console.error('Warning: could not sync package.json / capacitor.config.json:', e.message);
}


const javaDstDir = path.join(__dirname, 'android', 'app', 'src', 'main', 'java', 'com', 'moonstomper', 'chat');
fs.mkdirSync(javaDstDir, { recursive: true });
for (const jf of ['MainActivity.java', 'VoiceForegroundService.java', 'MoonStomperFirebaseMessagingService.java', 'NotificationReplyReceiver.java']) {
  const src = path.join(__dirname, jf);
  const dst = path.join(javaDstDir, jf);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, dst);
    console.log(`${jf} synchronized.`);
  }
}
