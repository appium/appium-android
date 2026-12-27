package io.appium.uiautomator2.unittest.fixture;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.os.Bundle;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

/** An alert over an activity that has views with the ids of an alert. */
public class AlertActivity extends Activity {
    public static final String TITLE = "title";

    // Fixed strings are intentional: this screen is only a test fixture.
    @SuppressLint("SetTextI18n")
    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        TextView clicked = new TextView(this);
        clicked.setId(android.R.id.custom);
        clicked.setText("Nothing");
        clicked.setContentDescription("clicked");
        root.addView(clicked);
        for (int id : new int[]{android.R.id.button1, android.R.id.button2}) {
            Button button = new Button(this);
            button.setId(id);
            button.setText("Activity");
            button.setOnClickListener(view -> clicked.setText("Activity"));
            root.addView(button);
        }
        setContentView(root);

        AlertDialog alert = new AlertDialog.Builder(this)
                .setTitle(getIntent().getStringExtra(TITLE))
                .setMessage("Delete this item?")
                .setPositiveButton("Alert", (dialog, which) -> clicked.setText("Alert"))
                .create();
        // UiAutomator does not see the activity behind a modal alert
        alert.getWindow().addFlags(WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL);
        alert.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND);
        alert.show();
    }
}
