/*
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * See the NOTICE file distributed with this work for additional
 * information regarding copyright ownership.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

package io.appium.uiautomator2.handler;

import android.view.KeyEvent;

import io.appium.uiautomator2.common.exceptions.InvalidElementStateException;
import io.appium.uiautomator2.common.exceptions.NoSuchDriverException;
import io.appium.uiautomator2.handler.request.SafeRequestHandler;
import io.appium.uiautomator2.http.AppiumResponse;
import io.appium.uiautomator2.http.IHttpRequest;
import io.appium.uiautomator2.model.AppiumUIA2Driver;
import io.appium.uiautomator2.model.Session;
import io.appium.uiautomator2.model.api.actions.W3CActionsModel;
import io.appium.uiautomator2.utils.w3c.ActionsPayload;
import io.appium.uiautomator2.utils.w3c.SessionActions;

public class W3CActions extends SafeRequestHandler {
    public W3CActions(String mappedUri) {
        super(mappedUri);
    }

    /**
     * Android handler for <a href="https://github.com/jlipps/simple-wd-spec#perform-actions">W3C actions endpoint</a>
     * <p>
     * All input source types are supported as well as multi-touch gestures.
     * <p>
     * The following additional item options are supported for <b>pointer</b> source:
     * <ul>
     * <li>pressure - A value in range [0.0, 1.0], which defines pointer pressure,
     * where 1.0 is the normal pressure (the default value) and 0.0 means no pressure.</li>
     * <li>size - A normalized value that describes the approximate size of the pointer touch area
     * in relation to the maximum detectable size of the device.
     * It represents some approximation of the area of the screen being
     * pressed; the actual value in pixels corresponding to the
     * touch is normalized with the device specific range of values
     * and scaled to a value between 0 and 1 (the default value).
     * The value of size can be used to determine fat touch events.</li>
     * </ul>
     * <p>
     * The <b>wheel</b> source supports <em>scroll</em> (deltaX/deltaY in pixels, positive is
     * right/down; the origin is the viewport or an element) and <em>pause</em> items.
     * The scrolled distance is approximate, because the target view decides how
     * it rounds and scales the wheel axis values (e.g. WebView or custom views).
     * <p>
     * A {@link KeyEvent} uses modifiers held by its keyboard source. Pointer and wheel
     * events combine modifiers from all keyboards. Held modifiers persist across requests
     * until keyUp or Release Actions.
     * <p>
     *
     * @param request JSON request formatted according to W3C actions endpoint compilation rules.
     * @return The standard {@link AppiumResponse} instance with return value or error code inside.
     */
    @Override
    protected AppiumResponse safeHandle(IHttpRequest request) {
        W3CActionsModel payload = ActionsPayload.parse(request.body());
        String sessionId = getSessionId(request);
        Session session = AppiumUIA2Driver.getInstance().getSessionOrThrow();
        if (!session.getSessionId().equals(sessionId)) {
            throw new NoSuchDriverException("The session identified by " + sessionId + " is not known");
        }
        SessionActions sessionActions = new SessionActions(session.getTouchState());
        if (sessionActions.perform(payload.actions, session.usesNativePointerTypes())) {
            return new AppiumResponse(sessionId);
        }
        throw new InvalidElementStateException(
            "Unable to perform W3C actions. Check the logcat output " +
            "for possible error reports and make sure your input actions chain is valid."
        );
    }
}
