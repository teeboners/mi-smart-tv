package mismarttv.sinteclado;

import android.inputmethodservice.InputMethodService;

// Teclado vacío de Mi Smart TV: Android exige un teclado activo y el de Google para TV se abre en pantalla
// aunque haya teclado físico. Este nunca muestra nada: se escribe con el teclado del PC.
public class SinTeclado extends InputMethodService {
    @Override
    public boolean onEvaluateInputViewShown() {
        return false;
    }

    @Override
    public boolean onEvaluateFullscreenMode() {
        return false;
    }
}
