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

import io.appium.uiautomator2.common.exceptions.InvalidElementStateException;
import io.appium.uiautomator2.handler.request.SafeRequestHandler;
import io.appium.uiautomator2.http.AppiumResponse;
import io.appium.uiautomator2.http.IHttpRequest;
import io.appium.uiautomator2.model.AppiumUIA2Driver;
import io.appium.uiautomator2.model.Session;

/**
 * Release held keys and contacts in reverse press order and reset pointer positions.
 * Repeating DELETE without new input succeeds without injecting another UP.
 */
public class ReleaseActions extends SafeRequestHandler {
    public ReleaseActions(String mappedUri) {
        super(mappedUri);
    }

    @Override
    protected AppiumResponse safeHandle(IHttpRequest request) {
        String sessionId = getSessionId(request);
        Session session = AppiumUIA2Driver.getInstance().getSessionOrThrow(sessionId);
        if (!session.getTouchState().release()) {
            throw new InvalidElementStateException("Could not release W3C keys or pointers");
        }
        return new AppiumResponse(sessionId);
    }
}
