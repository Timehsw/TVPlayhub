package com.tvbox.web.config;

import org.springframework.context.annotation.Configuration;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

/** The browser UI and API share an origin, including behind a NAS reverse proxy. */
@Configuration
public class CorsConfig implements WebMvcConfigurer {
}
