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

package io.appium.uiautomator2.common.exceptions;

/**
 * An XPath selector that cannot be used: it does not parse, or it fails while it is evaluated
 * (a type error, or a limit of the evaluation that is hit). The error is the same "invalid selector" one.
 */
public class XPathLookupException extends InvalidSelectorException {
    private XPathLookupException(String message, Throwable t) {
        super(message, t);
    }

    /** For an expression that does not parse */
    public static XPathLookupException parseFailure(String xpath, Throwable cause) {
        return new XPathLookupException(
                String.format("Could not parse XPath %s: %s", xpath, reason(cause)), cause);
    }

    /** For a valid expression that has failed while being evaluated */
    public static XPathLookupException evaluationFailure(String xpath, Throwable cause) {
        return new XPathLookupException(
                String.format("Could not evaluate XPath %s: %s", xpath, reason(cause)), cause);
    }

    /** For an expression that is too long to be parsed safely */
    public static XPathLookupException tooLong(int length, int maxLength) {
        return new XPathLookupException(String.format(
                "The XPath is %d characters long, while at most %d are allowed", length, maxLength), null);
    }

    private static String reason(Throwable cause) {
        return cause.getMessage() == null ? cause.getClass().getSimpleName() : cause.getMessage();
    }
}
