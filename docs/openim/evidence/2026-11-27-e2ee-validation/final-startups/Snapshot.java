package ac.xim.qa.snapshot;

import android.accessibilityservice.AccessibilityServiceInfo;
import android.app.Activity;
import android.app.Instrumentation;
import android.app.UiAutomation;
import android.graphics.Rect;
import android.os.Bundle;
import android.util.Xml;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;
import java.io.File;
import java.io.FileOutputStream;
import java.util.List;
import org.xmlpull.v1.XmlSerializer;

/** Owned-emulator QA only: read the active app hierarchy without waiting for
 * animation idleness. This APK never changes XIM code, settings, or app data. */
public final class Snapshot extends Instrumentation {
    private Bundle arguments;
    private int count;

    @Override public void onCreate(Bundle input) {
        super.onCreate(input);
        arguments = input;
        start();
    }

    private void attribute(XmlSerializer xml, String key, Object value) throws Exception {
        xml.attribute(null, key, value == null ? "" : value.toString());
    }

    private void node(XmlSerializer xml, AccessibilityNodeInfo item, int depth) throws Exception {
        if (++count > 5000 || depth > 80) throw new IllegalStateException("Hierarchy bound exceeded");
        Rect bounds = new Rect();
        item.getBoundsInScreen(bounds);
        xml.startTag(null, "node");
        attribute(xml, "package", item.getPackageName());
        attribute(xml, "class", item.getClassName());
        attribute(xml, "text", item.getText());
        attribute(xml, "content-desc", item.getContentDescription());
        attribute(xml, "resource-id", item.getViewIdResourceName());
        attribute(xml, "enabled", item.isEnabled());
        attribute(xml, "clickable", item.isClickable());
        attribute(xml, "visible-to-user", item.isVisibleToUser());
        attribute(xml, "password", item.isPassword());
        attribute(xml, "bounds", "[" + bounds.left + "," + bounds.top + "][" + bounds.right + "," + bounds.bottom + "]");
        for (int index = 0; index < item.getChildCount(); index++) {
            AccessibilityNodeInfo child = item.getChild(index);
            if (child != null) {
                try { node(xml, child, depth + 1); } finally { child.recycle(); }
            }
        }
        xml.endTag(null, "node");
    }

    @Override public void onStart() {
        Bundle result = new Bundle();
        AccessibilityNodeInfo root = null;
        String stage = "arguments";
        try {
            String name = arguments.getString("output", "");
            String target = arguments.getString("package", "");
            if (!name.matches("[A-Za-z0-9_-]{1,80}\\.xml") || !target.equals("com.anonymous.example"))
                throw new IllegalArgumentException("Invalid owned QA target");
            File file = new File(getContext().getFilesDir(), name);
            if (file.exists()) throw new IllegalStateException("Preserve previous snapshot");
            stage = "connect";
            UiAutomation automation = getUiAutomation(UiAutomation.FLAG_DONT_SUPPRESS_ACCESSIBILITY_SERVICES);
            AccessibilityServiceInfo info = automation.getServiceInfo();
            info.flags |= AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS
                | AccessibilityServiceInfo.FLAG_REPORT_VIEW_IDS
                | AccessibilityServiceInfo.FLAG_INCLUDE_NOT_IMPORTANT_VIEWS;
            automation.setServiceInfo(info);
            stage = "foreground-root";
            long deadline = android.os.SystemClock.uptimeMillis() + 10000;
            while (root == null && android.os.SystemClock.uptimeMillis() < deadline) {
                for (AccessibilityWindowInfo window : automation.getWindows()) {
                    AccessibilityNodeInfo candidate = window.getRoot();
                    if (candidate != null && target.equals(String.valueOf(candidate.getPackageName())) && window.isActive()) {
                        root = candidate;
                    } else if (candidate != null) candidate.recycle();
                    window.recycle();
                    if (root != null) break;
                }
                if (root == null) {
                    AccessibilityNodeInfo candidate = automation.getRootInActiveWindow();
                    if (candidate != null && target.equals(String.valueOf(candidate.getPackageName()))) root = candidate;
                    else if (candidate != null) candidate.recycle();
                }
                if (root == null) android.os.SystemClock.sleep(100);
            }
            if (root == null) throw new IllegalStateException("Expected XIM foreground window unavailable");
            stage = "serialize";
            try (FileOutputStream output = new FileOutputStream(file)) {
                XmlSerializer xml = Xml.newSerializer();
                xml.setOutput(output, "UTF-8");
                xml.startDocument("UTF-8", true);
                xml.startTag(null, "hierarchy");
                node(xml, root, 0);
                xml.endTag(null, "hierarchy");
                xml.endDocument();
            }
            result.putBoolean("captured", true);
            result.putInt("nodes", count);
            result.putString("target", target);
            finish(Activity.RESULT_OK, result);
        } catch (Exception error) {
            result.putString("stage", stage);
            result.putString("failure", error.getMessage());
            result.putString("failureType", error.getClass().getSimpleName());
            finish(Activity.RESULT_CANCELED, result);
        } finally {
            if (root != null) root.recycle();
        }
    }
}
