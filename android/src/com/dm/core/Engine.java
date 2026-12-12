package com.dm.core;

/** 一个正在执行的下载。run() 返回 "done" 或 "paused"，失败抛异常。 */
public interface Engine {
    String run() throws Exception;
    void stop();

    interface Listener {
        /** 探测到服务器给的文件名后，由管理器处理重名 */
        void onNamed(Task t);
    }
}
