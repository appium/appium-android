package io.appium.uiautomator2.model.api.actions;

import io.appium.uiautomator2.model.RequiredField;
import io.appium.uiautomator2.model.api.BaseModel;

public class W3CGestureModel extends BaseModel {
    @RequiredField
    public String type;
    public Long duration;
    public Object origin;
    public Object element;
    public Boolean onlyIfNecessary;
    public Double x;
    public Double y;
    public Double deltaX;
    public Double deltaY;
    public Integer button;
    public String value;
    public Double size;
    public Double pressure;
    public Double width;
    public Double height;
    public Integer tiltX;
    public Integer tiltY;
    public Double altitudeAngle;
    public Double azimuthAngle;
    public Integer twist;
    public Double tangentialPressure;

    public W3CGestureModel() {}
}
