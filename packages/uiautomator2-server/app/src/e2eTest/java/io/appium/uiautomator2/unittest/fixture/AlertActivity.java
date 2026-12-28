package io.appium.uiautomator2.unittest.fixture;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.Dialog;
import android.os.Bundle;
import android.view.Gravity;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

/** Alerts over an activity that has views with the ids of an alert. */
public class AlertActivity extends Activity {
    public static final String TITLE = "title";
    /** The id of the text in a second dialog. */
    public static final String CUSTOM_DIALOG_TEXT_ID = "customDialogTextId";
    public static final String CUSTOM_DIALOG_FLAGS = "customDialogFlags";
    public static final String HAS_CUSTOM_DIALOG_BUTTON = "hasCustomDialogButton";
    public static final String HAS_CUSTOM_DIALOG_PANELS = "hasCustomDialogPanels";
    public static final String IS_CUSTOM_DIALOG_ON_TOP = "isCustomDialogOnTop";

    private TextView clicked;

    // Fixed strings are intentional: this screen is only a test fixture.
    @SuppressLint("SetTextI18n")
    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        clicked = new TextView(this);
        clicked.setId(android.R.id.custom);
        clicked.setText("Nothing");
        clicked.setContentDescription("clicked");
        root.addView(clicked);
        for (int id : new int[]{android.R.id.button1, android.R.id.button2}) {
            root.addView(createButton(id, "Activity"));
        }
        setContentView(root);

        int customDialogTextId = getIntent().getIntExtra(CUSTOM_DIALOG_TEXT_ID, 0);
        if (customDialogTextId == 0) {
            show(createAlert(), Gravity.CENTER);
        } else if (getIntent().getBooleanExtra(IS_CUSTOM_DIALOG_ON_TOP, false)) {
            show(createAlert(), Gravity.BOTTOM);
            show(createCustomDialog(customDialogTextId), Gravity.TOP);
        } else {
            show(createCustomDialog(customDialogTextId), Gravity.TOP);
            show(createAlert(), Gravity.BOTTOM);
        }
    }

    private Dialog createAlert() {
        return new AlertDialog.Builder(this)
                .setTitle(getIntent().getStringExtra(TITLE))
                .setMessage("Delete this item?")
                .setPositiveButton("Alert", (dialog, which) -> clicked.setText("Alert"))
                .create();
    }

    @SuppressLint("SetTextI18n")
    private Dialog createCustomDialog(int textId) {
        LinearLayout content = new LinearLayout(this);
        TextView text = new TextView(this);
        text.setId(textId);
        text.setText("Custom text");
        content.addView(text);
        Dialog dialog;
        if (getIntent().getBooleanExtra(HAS_CUSTOM_DIALOG_PANELS, false)) {
            dialog = new AlertDialog.Builder(this).setView(content).create();
        } else {
            dialog = new Dialog(this);
            dialog.setContentView(content);
        }
        dialog.getWindow().addFlags(getIntent().getIntExtra(CUSTOM_DIALOG_FLAGS, 0));
        if (getIntent().getBooleanExtra(HAS_CUSTOM_DIALOG_BUTTON, true)) {
            Button button = createButton(android.R.id.button1, "Custom");
            button.setOnClickListener(view -> {
                clicked.setText("Custom");
                dialog.dismiss();
            });
            content.addView(button);
        }
        return dialog;
    }

    private Button createButton(int id, String label) {
        Button button = new Button(this);
        button.setId(id);
        button.setText(label);
        button.setOnClickListener(view -> clicked.setText(label));
        return button;
    }

    private static void show(Dialog dialog, int gravity) {
        // UiAutomator does not see the windows behind a modal dialog
        dialog.getWindow().addFlags(WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL);
        dialog.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND);
        dialog.getWindow().setGravity(gravity);
        dialog.show();
    }
}
