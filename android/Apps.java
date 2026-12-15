package mismarttv.sinteclado;

import android.content.Context;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.drawable.Drawable;
import android.os.Looper;
import android.util.Base64;
import java.io.ByteArrayOutputStream;

// Lista las apps instaladas por el usuario: paquete, versión, nombre e ícono PNG, separados por tabuladores.
// Corre con app_process (como scrcpy), sin instalar nada. Se le pregunta a Android y no al APK porque las apps de
// Play Store vienen en partes y muchos íconos son dibujos vectoriales.
public class Apps {
    private static final int SIZE = 112; // el doble de lo que mide en la TV, para pantallas con zoom

    public static void main(String[] args) throws Exception {
        Looper.prepareMainLooper();
        Class<?> activityThread = Class.forName("android.app.ActivityThread");
        Object thread = activityThread.getMethod("systemMain").invoke(null);
        Context context = (Context) activityThread.getMethod("getSystemContext").invoke(thread);
        PackageManager pm = context.getPackageManager();
        for (PackageInfo info : pm.getInstalledPackages(0)) {
            ApplicationInfo app = info.applicationInfo;
            if ((app.flags & ApplicationInfo.FLAG_SYSTEM) != 0) continue;
            System.out.println(info.packageName + "\t" + info.versionName + "\t"
                + pm.getApplicationLabel(app).toString().replaceAll("\\s+", " ") + "\t" + png(pm.getApplicationIcon(app)));
        }
        System.exit(0);
    }

    private static String png(Drawable icon) {
        Bitmap bitmap = Bitmap.createBitmap(SIZE, SIZE, Bitmap.Config.ARGB_8888);
        icon.setBounds(0, 0, SIZE, SIZE);
        icon.draw(new Canvas(bitmap));
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        bitmap.compress(Bitmap.CompressFormat.PNG, 100, out);
        return Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
    }
}
