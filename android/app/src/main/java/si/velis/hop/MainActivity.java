package si.velis.hop;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(HopAlarmPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
