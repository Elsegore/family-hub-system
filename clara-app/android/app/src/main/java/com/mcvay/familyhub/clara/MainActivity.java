package com.mcvay.familyhub.clara;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(FamilyHubUpdatePlugin.class);
        super.onCreate(savedInstanceState);
    }
}
