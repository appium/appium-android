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

package io.appium.uiautomator2.utils.w3c;

import android.util.LongSparseArray;
import android.view.MotionEvent;

import androidx.annotation.Nullable;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

public class ActionTokens {
    private final Set<Long> pauseStarts = new HashSet<>();
    private boolean exactOffsets;
    private boolean hasElementMoves;
    private boolean cancelPreviousGesture;
    private boolean endsPreviousGesture;
    private final Map<String, MotionEvent.PointerCoords> positions = new HashMap<>();
    private final List<String> pointerSources = new ArrayList<>();
    private final LongSparseArray<List<InputEventParams>> tokenizedActions = new LongSparseArray<>();
    private final LongSparseArray<List<PointerMoveTarget>> pointerMoves = new LongSparseArray<>();

    void useExactOffsets() {
        exactOffsets = true;
    }

    boolean usesExactOffsets() {
        return exactOffsets;
    }

    void addPauseStart(long delta) {
        pauseStarts.add(delta);
    }

    boolean startsPauseAt(long delta) {
        return pauseStarts.contains(delta);
    }

    void markElementMove() {
        hasElementMoves = true;
    }

    boolean hasElementMoves() {
        return hasElementMoves;
    }

    boolean shouldCancelPreviousGesture() {
        return cancelPreviousGesture;
    }

    void setCancelPreviousGesture(boolean cancel) {
        cancelPreviousGesture = cancel;
    }

    boolean endsPreviousGesture() {
        return endsPreviousGesture;
    }

    void setEndsPreviousGesture(boolean ending) {
        endsPreviousGesture = ending;
    }

    void setPosition(String source, MotionEvent.PointerCoords coordinates) {
        positions.put(source, coordinates);
    }

    Map<String, MotionEvent.PointerCoords> getPositions() {
        return positions;
    }

    List<String> getPointerSources() {
        return pointerSources;
    }

    void addPointerMoveAt(long timeDelta, PointerMoveTarget target) {
        List<PointerMoveTarget> moves = pointerMoves.get(timeDelta);
        if (moves == null) {
            moves = new ArrayList<>();
            pointerMoves.put(timeDelta, moves);
        }
        moves.add(target);
    }

    List<PointerMoveTarget> pointerMovesAt(long timeDelta) {
        return pointerMoves.get(timeDelta, Collections.emptyList());
    }

    long dispatchEnd() {
        int moveSlots = pointerMoves.size();
        long lastMove = moveSlots == 0 ? -1 : pointerMoves.keyAt(moveSlots - 1);
        return Math.max(maxTimeDelta(), lastMove);
    }

    public void addEventAt(long timeDelta, @Nullable InputEventParams event) {
        List<InputEventParams> allParams = tokenizedActions.get(timeDelta);
        if (allParams == null) {
            final List<InputEventParams> param = new ArrayList<>();
            if (event != null) {
                param.add(event);
            }
            tokenizedActions.put(timeDelta, param);
        } else if (event != null) {
            allParams.add(event);
        }
    }

    public int size() {
        return tokenizedActions.size();
    }

    public long maxTimeDelta() {
        return isEmpty() ? -1 : timeDeltaAt(size() - 1);
    }

    public boolean isEmpty() {
        return size() == 0;
    }

    @Nullable
    public List<InputEventParams> eventsAt(long timeDelta) {
        return tokenizedActions.get(timeDelta);
    }

    public List<InputEventParams> eventsAtIndex(int index) {
        return tokenizedActions.valueAt(index);
    }

    public long timeDeltaAt(int index) {
        return tokenizedActions.keyAt(index);
    }
}
