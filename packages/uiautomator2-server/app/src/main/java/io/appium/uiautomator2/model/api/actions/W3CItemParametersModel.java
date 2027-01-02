package io.appium.uiautomator2.model.api.actions;

import io.appium.uiautomator2.model.api.BaseModel;

public class W3CItemParametersModel extends BaseModel {
    public String pointerType;

    public W3CItemParametersModel() {}

    /** Set the pointer type to be used for Android input. */
    public void setPointerType(String pointerType) {
        this.pointerType = pointerType;
    }
}
