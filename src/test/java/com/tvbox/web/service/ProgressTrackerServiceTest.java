package com.tvbox.web.service;

import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class ProgressTrackerServiceTest {
    @Test
    void backgroundResultsBelongToTheRequestingSession() {
        ProgressTrackerService tracker = new ProgressTrackerService();
        String id = tracker.createProgress("first", 2);
        assertNull(tracker.getProgress("second", id));
        assertEquals(2, tracker.getProgress("first", id).getTotal());
        tracker.removeProgress(id);
        assertNull(tracker.getProgress("first", id));
    }
}
